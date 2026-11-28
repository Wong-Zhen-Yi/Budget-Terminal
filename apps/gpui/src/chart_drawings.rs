use budget_terminal_gpui::{
    backup::create_private_directory,
    market::{Candle, normalize_symbol},
};
use serde::{Deserialize, Serialize};
use std::{
    fmt::Write as _,
    fs::File,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::{
        Arc,
        mpsc::{Receiver, Sender, channel},
    },
    thread::{self, JoinHandle},
};

pub(super) const MAX_DRAWINGS: usize = 256;
const MAX_BYTES: u64 = 128 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Anchor {
    pub timestamp: i64,
    #[serde(with = "decimal")]
    pub price: f64,
}

// The standard decimal parser round-trips finite Rust floats, including prices
// near a scale boundary. Keep that exact value for hit testing and later edits.
mod decimal {
    use serde::{Deserialize, Deserializer, Serializer, de::Error};

    pub(super) fn serialize<S: Serializer>(price: &f64, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&format!("{price:e}"))
    }

    pub(super) fn deserialize<'de, D: Deserializer<'de>>(deserializer: D) -> Result<f64, D::Error> {
        String::deserialize(deserializer)?
            .parse()
            .map_err(D::Error::custom)
    }
}

impl Anchor {
    fn valid(self) -> bool {
        self.timestamp > 0 && self.price.is_finite()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub(super) enum Drawing {
    Horizontal {
        #[serde(with = "decimal")]
        price: f64,
    },
    Trend {
        start: Anchor,
        end: Anchor,
    },
}

impl Drawing {
    fn valid(self) -> bool {
        match self {
            Self::Horizontal { price } => price.is_finite(),
            Self::Trend { start, end } => start.valid() && end.valid() && start != end,
        }
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Document {
    version: u32,
    drawings: Vec<Drawing>,
}

#[derive(Clone, PartialEq, Eq)]
pub(super) struct DrawingFile(PathBuf);

impl DrawingFile {
    pub fn for_symbol(directory: &Path, symbol: &str) -> io::Result<Self> {
        let symbol = normalize_symbol(symbol).map_err(|_| invalid("Invalid drawing symbol."))?;
        // Encoding avoids path metacharacters and reserved device names on Windows.
        let mut filename = String::from("ticker-");
        for byte in symbol.bytes() {
            write!(&mut filename, "{byte:02x}").expect("writing to String cannot fail");
        }
        filename.push_str(".json");
        Ok(Self(directory.join("chart-drawings").join(filename)))
    }

    fn load(&self) -> io::Result<Arc<[Drawing]>> {
        let file = match File::open(&self.0) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Arc::from([])),
            Err(error) => return Err(error),
        };
        let mut bytes = Vec::new();
        file.take(MAX_BYTES + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 > MAX_BYTES {
            return Err(invalid("Chart drawings exceed their size limit."));
        }
        let document: Document = serde_json::from_slice(&bytes)?;
        if document.version != 1 {
            return Err(invalid("Unsupported chart drawing file version."));
        }
        validate(&document.drawings)?;
        Ok(document.drawings.into())
    }

    fn replace(&self, expected: &[Drawing], drawings: &[Drawing]) -> io::Result<()> {
        // The desktop owns the instance lock and the worker serializes requests.
        // Recheck the file in case it was changed externally since opening it.
        if *self.load()? != *expected {
            return Err(invalid("Chart drawings changed on disk."));
        }
        validate(drawings)?;
        let directory = self
            .0
            .parent()
            .expect("constructed drawing path has a parent");
        create_private_directory(directory)?;
        let mut staged = tempfile::NamedTempFile::new_in(directory)?;
        let document = Document {
            version: 1,
            drawings: drawings.to_vec(),
        };
        serde_json::to_writer(&mut staged, &document)?;
        staged.write_all(b"\n")?;
        staged.as_file().sync_all()?;
        staged.persist(&self.0)?;
        #[cfg(unix)]
        File::open(directory)?.sync_all()?;
        Ok(())
    }
}

fn invalid(message: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

fn validate(drawings: &[Drawing]) -> io::Result<()> {
    if drawings.len() > MAX_DRAWINGS || !drawings.iter().copied().all(Drawing::valid) {
        return Err(invalid("Invalid chart drawing data."));
    }
    Ok(())
}

enum Command {
    Load(DrawingFile, Sender<io::Result<Arc<[Drawing]>>>),
    Replace {
        file: DrawingFile,
        expected: Arc<[Drawing]>,
        next: Arc<[Drawing]>,
        response: Sender<io::Result<()>>,
    },
}

pub(super) struct Store {
    sender: Option<Sender<Command>>,
    worker: Option<JoinHandle<()>>,
}

impl Store {
    pub fn start() -> Self {
        let (sender, receiver) = channel();
        let worker = thread::spawn(move || {
            while let Ok(command) = receiver.recv() {
                match command {
                    Command::Load(file, response) => {
                        let _ = response.send(file.load());
                    }
                    Command::Replace {
                        file,
                        expected,
                        next,
                        response,
                    } => {
                        let _ = response.send(file.replace(&expected, &next));
                    }
                }
            }
        });
        Self {
            sender: Some(sender),
            worker: Some(worker),
        }
    }

    pub fn load(&self, file: DrawingFile) -> Receiver<io::Result<Arc<[Drawing]>>> {
        let (send, receive) = channel();
        let _ = self
            .sender
            .as_ref()
            .expect("store is active")
            .send(Command::Load(file, send));
        receive
    }

    pub fn replace(
        &self,
        file: DrawingFile,
        expected: Arc<[Drawing]>,
        next: Arc<[Drawing]>,
    ) -> Receiver<io::Result<()>> {
        let (response, receive) = channel();
        let _ = self
            .sender
            .as_ref()
            .expect("store is active")
            .send(Command::Replace {
                file,
                expected,
                next,
                response,
            });
        receive
    }
}

impl Drop for Store {
    fn drop(&mut self) {
        drop(self.sender.take());
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

pub(super) fn candle_coordinate(candles: &[Candle], timestamp: i64) -> f64 {
    match candles.binary_search_by_key(&timestamp, |candle| candle.timestamp) {
        Ok(index) => index as f64,
        Err(_) if candles.len() == 1 => 0.,
        Err(index) => {
            // Extrapolation lets segments whose endpoints are outside the loaded
            // period still cross the plot. Interpolation handles weekly views.
            let before = index.saturating_sub(1).min(candles.len() - 2);
            let start = candles[before].timestamp;
            let end = candles[before + 1].timestamp;
            let offset = (timestamp - start) as f64 / (end - start) as f64;
            before as f64 + offset
        }
    }
}

type UnitPoint = (f64, f64);

pub(super) fn clip_segment(start: UnitPoint, end: UnitPoint) -> Option<(UnitPoint, UnitPoint)> {
    fn visible(origin: f64, delta: f64) -> Option<(f64, f64)> {
        if !origin.is_finite() || !delta.is_finite() {
            return None;
        }
        if delta == 0. {
            return (0. ..=1.).contains(&origin).then_some((0., 1.));
        }
        let entry = -origin / delta;
        let exit = (1. - origin) / delta;
        Some((entry.min(exit), entry.max(exit)))
    }
    let dx = end.0 - start.0;
    let dy = end.1 - start.1;
    let (min_x, max_x) = visible(start.0, dx)?;
    let (min_y, max_y) = visible(start.1, dy)?;
    let entry = min_x.max(min_y).max(0.);
    let exit = max_x.min(max_y).min(1.);
    let point_at = |t| {
        (
            dx.mul_add(t, start.0).clamp(0., 1.),
            dy.mul_add(t, start.1).clamp(0., 1.),
        )
    };
    (entry <= exit).then(|| (point_at(entry), point_at(exit)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn annotations_project_across_intervals_and_clip_to_the_pane() {
        let candles: Vec<_> = [100, 200, 250]
            .map(|timestamp| Candle {
                timestamp,
                open: 50.,
                high: 52.,
                low: 49.,
                close: 50.,
                volume: None,
            })
            .into();
        assert_eq!(candle_coordinate(&candles, 75), -0.25);
        assert_eq!(candle_coordinate(&candles, 125), 0.25);
        assert_eq!(candle_coordinate(&candles, 225), 1.5);
        assert_eq!(candle_coordinate(&candles, 300), 3.);
        assert_eq!(
            clip_segment((-1., -0.5), (3., 1.5)),
            Some(((0., 0.), (1., 0.5))),
        );
        assert!(clip_segment((-1., -0.5), (3., -0.5)).is_none());
        assert!(clip_segment((-3., -3.), (-1., -1.)).is_none());
    }

    #[test]
    fn worker_serializes_edits_and_flushes_before_reopening() {
        let directory = tempfile::tempdir().unwrap();
        let spy = DrawingFile::for_symbol(directory.path(), "spy").unwrap();
        let aapl = DrawingFile::for_symbol(directory.path(), "AAPL").unwrap();
        let first: Arc<[Drawing]> = Arc::from([Drawing::Horizontal { price: 479.68 }]);
        let trend = Drawing::Trend {
            start: Anchor {
                timestamp: 1_792_000_000,
                price: 559.61,
            },
            end: Anchor {
                timestamp: 1_792_864_000,
                price: 579.60,
            },
        };
        let second: Arc<[Drawing]> = Arc::from([first[0], trend]);
        let store = Store::start();
        store.replace(spy.clone(), Arc::from([]), first.clone());
        store.replace(spy.clone(), first, second.clone());
        assert_eq!(store.load(spy.clone()).recv().unwrap().unwrap(), second);
        assert!(store.load(aapl).recv().unwrap().unwrap().is_empty());
        store.replace(spy.clone(), second, Arc::from([trend]));
        drop(store);
        let reopened = Store::start();
        assert_eq!(*reopened.load(spy).recv().unwrap().unwrap(), [trend],);
    }

    #[test]
    fn malformed_newer_and_external_edits_are_never_replaced() {
        let directory = tempfile::tempdir().unwrap();
        let file = DrawingFile::for_symbol(directory.path(), "CON").unwrap();
        create_private_directory(file.0.parent().unwrap()).unwrap();
        for content in [
            b"{".as_slice(),
            br#"{"version":2,"drawings":[]}"#,
            br#"{"version":1,"drawings":[],"other":true}"#,
            br#"{"version":1,"drawings":[{"type":"horizontal","price":"41.31"}]}"#,
        ] {
            std::fs::write(&file.0, content).unwrap();
            assert!(
                file.replace(&[], &[Drawing::Horizontal { price: 124. }])
                    .is_err()
            );
            assert_eq!(std::fs::read(&file.0).unwrap(), content);
        }
        assert!(
            !file
                .0
                .file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("CON")
        );
        assert!(DrawingFile::for_symbol(directory.path(), "../bad").is_err());
    }
}
