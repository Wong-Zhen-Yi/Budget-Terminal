use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fmt,
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{Arc, Mutex, mpsc},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

const DAY: i64 = 86_400;
const FRESH_SECONDS: i64 = 30 * 60;
const RETAIN_SECONDS: i64 = 30 * DAY;
const PROTOCOL: u32 = 1;
const MAX_REPLY: u64 = 2 * 1024 * 1024;
const HELPER_TIMEOUT: Duration = Duration::from_secs(12);

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
pub struct Candle {
    pub timestamp: i64,
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub close: f64,
    pub volume: Option<f64>,
}

impl Candle {
    fn valid(&self) -> bool {
        self.timestamp > 0
            && [self.open, self.high, self.low, self.close]
                .into_iter()
                .all(f64::is_finite)
            && self.low <= self.open
            && self.low <= self.close
            && self.open <= self.high
            && self.close <= self.high
            && self
                .volume
                .is_none_or(|value| value.is_finite() && value >= 0.0)
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Range {
    Month,
    Quarter,
    Year,
    FiveYears,
}

impl Range {
    pub const ALL: [Self; 4] = [Self::Month, Self::Quarter, Self::Year, Self::FiveYears];

    pub const fn label(self) -> &'static str {
        match self {
            Self::Month => "1M",
            Self::Quarter => "3M",
            Self::Year => "1Y",
            Self::FiveYears => "5Y",
        }
    }

    const fn days(self) -> i64 {
        match self {
            Self::Month => 31,
            Self::Quarter => 93,
            Self::Year => 366,
            Self::FiveYears => 1830,
        }
    }

    const fn interval(self) -> &'static str {
        if matches!(self, Self::FiveYears) {
            "1wk"
        } else {
            "1d"
        }
    }
}

#[derive(Clone, Copy)]
pub enum Priority {
    Startup,
    Interactive,
}

impl Priority {
    const fn spacing(self) -> Duration {
        match self {
            Self::Startup => Duration::from_millis(334),
            Self::Interactive => Duration::from_millis(250),
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum MarketError {
    InvalidSymbol,
    Unavailable,
    NoData,
    RateLimited,
    Timeout,
    Temporary,
    InvalidReply,
    Cache,
}

impl fmt::Display for MarketError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::InvalidSymbol => "Enter a ticker using letters, numbers, or . ^ = -.",
            Self::Unavailable => {
                "Yahoo helper unavailable. Check Node.js and install workspace dependencies."
            }
            Self::NoData => "Yahoo returned no valid prices for the requested symbol and range.",
            Self::RateLimited => "Yahoo rate limit reached. Try later.",
            Self::Timeout => "Yahoo helper timed out.",
            Self::Temporary => "Yahoo request failed.",
            Self::InvalidReply => "Yahoo helper returned an invalid response.",
            Self::Cache => "The market cache could not be read or written.",
        })
    }
}

pub fn normalize_symbol(raw: &str) -> Result<String, MarketError> {
    let symbol = raw.trim().to_ascii_uppercase();
    if symbol.is_empty()
        || symbol.len() > 24
        || !symbol
            .bytes()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || b".^=-".contains(&c))
    {
        return Err(MarketError::InvalidSymbol);
    }
    Ok(symbol)
}

#[derive(Clone)]
pub struct Series {
    pub currency: Option<String>,
    pub bars: Arc<[Candle]>,
    pub fetched_at: i64,
}

#[derive(Serialize)]
struct Request<'a> {
    version: u32,
    symbol: &'a str,
    start: i64,
    end: i64,
    interval: &'static str,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Response {
    version: u32,
    body: ResponseBody,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
enum ResponseBody {
    Chart {
        currency: Option<String>,
        bars: Vec<WireCandle>,
    },
    Unavailable,
    Invalid,
    RateLimited,
    Temporary,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WireCandle {
    timestamp: Option<i64>,
    open: Option<f64>,
    high: Option<f64>,
    low: Option<f64>,
    close: Option<f64>,
    volume: Option<f64>,
}

impl WireCandle {
    fn normalize(self) -> Option<Candle> {
        let bar = Candle {
            timestamp: self.timestamp?,
            open: self.open?,
            high: self.high?,
            low: self.low?,
            close: self.close?,
            volume: self.volume,
        };
        bar.valid().then_some(bar)
    }
}

fn decode(reply: &[u8], fetched_at: i64, start: i64, end: i64) -> Result<Series, MarketError> {
    let parsed: Response = serde_json::from_slice(reply).map_err(|_| MarketError::InvalidReply)?;
    if parsed.version != PROTOCOL {
        return Err(MarketError::InvalidReply);
    }
    let (currency, bars) = match parsed.body {
        ResponseBody::Chart { currency, bars } => (currency, bars),
        ResponseBody::Invalid => return Err(MarketError::NoData),
        ResponseBody::Unavailable => return Err(MarketError::Unavailable),
        ResponseBody::RateLimited => return Err(MarketError::RateLimited),
        ResponseBody::Temporary => return Err(MarketError::Temporary),
    };
    let bars: BTreeMap<_, _> = bars
        .into_iter()
        .filter_map(WireCandle::normalize)
        .filter(|bar| (start..end).contains(&bar.timestamp))
        .map(|bar| (bar.timestamp, bar))
        .collect();
    if bars.is_empty() {
        return Err(MarketError::NoData);
    }
    let currency = currency.filter(|value| {
        (3..=4).contains(&value.len()) && value.bytes().all(|c| c.is_ascii_alphabetic())
    });
    Ok(Series {
        currency,
        bars: bars.into_values().collect(),
        fetched_at,
    })
}

struct Helper {
    child: Child,
    input: ChildStdin,
    replies: mpsc::Receiver<Vec<u8>>,
}

impl Helper {
    fn start() -> Result<Self, MarketError> {
        let node = std::env::var_os("BUDGET_TERMINAL_GPUI_NODE").unwrap_or_else(|| "node".into());
        let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("helper/yahoo.mjs");
        let mut child = Command::new(node)
            .arg(script)
            .env_remove("NODE_OPTIONS")
            .env_remove("NODE_TLS_REJECT_UNAUTHORIZED")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| MarketError::Unavailable)?;
        let input = child.stdin.take().expect("GPUI helper stdin was piped");
        let output = child.stdout.take().expect("GPUI helper stdout was piped");
        let (send, replies) = mpsc::sync_channel(1);
        thread::spawn(move || {
            let mut reader = BufReader::new(output);
            loop {
                let mut line = Vec::new();
                match (&mut reader)
                    .take(MAX_REPLY + 1)
                    .read_until(b'\n', &mut line)
                {
                    Ok(length)
                        if length > 0 && length as u64 <= MAX_REPLY && line.ends_with(b"\n") => {}
                    _ => break,
                }
                if send.send(line).is_err() {
                    break;
                }
            }
        });
        Ok(Self {
            child,
            input,
            replies,
        })
    }

    fn request(&mut self, request: &Request<'_>) -> Result<Vec<u8>, MarketError> {
        let mut bytes = serde_json::to_vec(request).map_err(|_| MarketError::InvalidReply)?;
        bytes.push(b'\n');
        self.input
            .write_all(&bytes)
            .map_err(|_| MarketError::Temporary)?;
        match self.replies.recv_timeout(HELPER_TIMEOUT) {
            Ok(reply) => Ok(reply),
            Err(mpsc::RecvTimeoutError::Disconnected) => Err(MarketError::Temporary),
            Err(mpsc::RecvTimeoutError::Timeout) => Err(MarketError::Timeout),
        }
    }
}

impl Drop for Helper {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Default)]
struct Provider {
    helper: Option<Helper>,
    last_start: Option<(Instant, Duration)>,
    throttled_since: Option<Instant>,
}

impl Provider {
    fn fetch(&mut self, request: &Request<'_>, priority: Priority) -> Result<Series, MarketError> {
        if self
            .throttled_since
            .is_some_and(|time| time.elapsed() < Duration::from_secs(60))
        {
            return Err(MarketError::RateLimited);
        }
        for attempt in 0..2 {
            let spacing = priority.spacing();
            if let Some((started, previous_spacing)) = self.last_start {
                thread::sleep(
                    spacing
                        .max(previous_spacing)
                        .saturating_sub(started.elapsed()),
                );
            }
            if self.helper.is_none() {
                self.helper = Some(Helper::start()?);
            }
            self.last_start = Some((Instant::now(), spacing));
            let reply = self.helper.as_mut().unwrap().request(request);
            let result = match reply {
                Ok(bytes) => decode(&bytes, now(), request.start, request.end),
                Err(error) => {
                    self.helper = None;
                    Err(error)
                }
            };
            match result {
                Err(MarketError::RateLimited) => {
                    self.throttled_since = Some(Instant::now());
                    return result;
                }
                Err(MarketError::Temporary) if attempt == 0 => {
                    thread::sleep(Duration::from_millis(500))
                }
                _ => return result,
            }
        }
        unreachable!()
    }
}

pub struct Market {
    directory: PathBuf,
    provider: Mutex<Provider>,
}

pub struct LoadedSeries {
    pub series: Option<Series>,
    pub provider_error: Option<MarketError>,
    pub cache_error: Option<MarketError>,
}

impl Market {
    pub fn new(directory: PathBuf) -> Self {
        Self {
            directory,
            provider: Mutex::new(Provider::default()),
        }
    }

    pub fn cached(&self, symbol: &str, range: Range) -> Result<Option<Series>, MarketError> {
        let symbol = normalize_symbol(symbol)?;
        let cache = self.directory.join("market-v1.sqlite3");
        if !cache.exists() {
            return Ok(None);
        }
        Cache::open(&self.directory)
            .and_then(|cache| cache.read(&symbol, range, now()))
            .map_err(|_| MarketError::Cache)
    }

    pub fn load(
        &self,
        symbol: &str,
        range: Range,
        priority: Priority,
        force: bool,
    ) -> LoadedSeries {
        let symbol = match normalize_symbol(symbol) {
            Ok(symbol) => symbol,
            Err(error) => {
                return LoadedSeries {
                    series: None,
                    provider_error: Some(error),
                    cache_error: None,
                };
            }
        };
        // Read again after entering the provider queue so overlapping requests can reuse the result.
        let mut provider = self
            .provider
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        let cached = self.cached(&symbol, range);
        let mut cache_error = cached.as_ref().err().copied();
        let fallback = cached.ok().flatten();
        let start = now();
        if !force
            && fallback
                .as_ref()
                .is_some_and(|series| start - series.fetched_at < FRESH_SECONDS)
        {
            return LoadedSeries {
                series: fallback,
                provider_error: None,
                cache_error,
            };
        }
        let request = Request {
            version: PROTOCOL,
            symbol: &symbol,
            start: (start / DAY - range.days()) * DAY,
            end: start,
            interval: range.interval(),
        };
        match provider.fetch(&request, priority) {
            Ok(series) => {
                if Cache::open(&self.directory)
                    .and_then(|cache| cache.write(&symbol, range, &series))
                    .is_err()
                {
                    cache_error = Some(MarketError::Cache);
                }
                LoadedSeries {
                    series: Some(series),
                    provider_error: None,
                    cache_error,
                }
            }
            Err(error) => LoadedSeries {
                series: fallback,
                provider_error: Some(error),
                cache_error,
            },
        }
    }
}

impl Series {
    pub fn age_minutes(&self) -> i64 {
        (now() - self.fetched_at).max(0) / 60
    }
}

struct Cache(Connection);

impl Cache {
    fn open(directory: &Path) -> rusqlite::Result<Self> {
        // Inherit permissions from the platform data directory and keep records apart from market observations.
        crate::backup::create_private_directory(directory)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        let db = Connection::open(directory.join("market-v1.sqlite3"))?;
        db.busy_timeout(Duration::from_secs(2))?;
        db.execute_batch(
            "PRAGMA max_page_count = 524288;
             CREATE TABLE IF NOT EXISTS series (
                symbol TEXT NOT NULL, range TEXT NOT NULL, currency TEXT,
                fetched_at INTEGER NOT NULL, bars TEXT NOT NULL,
                PRIMARY KEY (symbol, range)
             ) STRICT;",
        )?;
        Ok(Self(db))
    }

    fn read(&self, symbol: &str, range: Range, at: i64) -> rusqlite::Result<Option<Series>> {
        let result = self
            .0
            .query_row(
                "SELECT currency, fetched_at, bars FROM series
             WHERE symbol = ?1 AND range = ?2 AND fetched_at BETWEEN ?3 AND ?4",
                params![symbol, range.label(), at - RETAIN_SECONDS, at],
                |row| Ok((row.get(0)?, row.get::<_, i64>(1)?, row.get::<_, String>(2)?)),
            )
            .optional()?;
        result
            .map(|(currency, fetched_at, json)| {
                let bars: Vec<Candle> = serde_json::from_str(&json).map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(
                        2,
                        rusqlite::types::Type::Text,
                        Box::new(error),
                    )
                })?;
                if bars.is_empty()
                    || !bars.iter().all(Candle::valid)
                    || !bars
                        .windows(2)
                        .all(|pair| pair[0].timestamp < pair[1].timestamp)
                {
                    return Err(rusqlite::Error::InvalidQuery);
                }
                Ok(Series {
                    currency,
                    bars: bars.into(),
                    fetched_at,
                })
            })
            .transpose()
    }

    fn write(&self, symbol: &str, range: Range, series: &Series) -> rusqlite::Result<()> {
        let json = serde_json::to_string(&series.bars[..])
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        self.0.execute(
            "INSERT INTO series (symbol, range, currency, fetched_at, bars) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(symbol, range) DO UPDATE SET currency=excluded.currency,
                fetched_at=excluded.fetched_at, bars=excluded.bars WHERE excluded.fetched_at >= series.fetched_at",
            params![symbol, range.label(), series.currency, series.fetched_at, json],
        )?;
        self.0.execute(
            "DELETE FROM series WHERE fetched_at < ?1",
            [series.fetched_at - RETAIN_SECONDS],
        )?;
        Ok(())
    }
}

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_secs() as i64)
}

#[cfg(test)]
mod tests {
    use super::*;

    const REPLY: &[u8] = br#"{"version":1,"body":{"kind":"chart","currency":"USD","bars":[
      {"timestamp":30,"open":12,"high":15,"low":10,"close":13,"volume":35},
      {"timestamp":20,"open":11,"high":12,"low":10,"close":100,"volume":35},
      {"timestamp":10,"open":12,"high":16,"low":10,"close":13,"volume":null},
      {"timestamp":30,"open":12,"high":15,"low":10,"close":14,"volume":50},
      {"timestamp":25,"open":null,"high":15,"low":10,"close":13,"volume":0},
      {"timestamp":55,"open":12,"high":15,"low":10,"close":13,"volume":35}
    ]}}"#;

    #[test]
    fn normalize_sorted_ohlc_and_apply_last_complete_duplicate() {
        let series = decode(REPLY, 50, 5, 50).unwrap();
        assert_eq!(series.currency.as_deref(), Some("USD"));
        assert_eq!(
            series.bars.iter().map(|b| b.timestamp).collect::<Vec<_>>(),
            [10, 30]
        );
        assert_eq!(series.bars[0].volume, None);
        assert_eq!(series.bars[1].close, 14.0);
        assert!(matches!(
            decode(br#"{"version":2,"body":{"kind":"invalid"}}"#, 50, 5, 50),
            Err(MarketError::InvalidReply)
        ));
        assert_eq!(normalize_symbol(" ^gspc "), Ok("^GSPC".into()));
        assert_eq!(
            normalize_symbol("https://example.com"),
            Err(MarketError::InvalidSymbol)
        );
    }

    #[test]
    fn cache_survives_reopen_and_keeps_newer_snapshot() {
        let directory = tempfile::tempdir().unwrap();
        let series = decode(REPLY, 80, 5, 50).unwrap();
        Cache::open(directory.path())
            .unwrap()
            .write("SPY", Range::Year, &series)
            .unwrap();
        let cache = Cache::open(directory.path()).unwrap();
        let older = decode(REPLY, 50, 5, 50).unwrap();
        cache.write("SPY", Range::Year, &older).unwrap();
        let restored = cache.read("SPY", Range::Year, 90).unwrap().unwrap();
        assert_eq!(&*restored.bars, &*series.bars);
        assert_eq!(restored.fetched_at, 80);
        assert!(cache.read("SPY", Range::Month, 90).unwrap().is_none());
        assert!(
            cache
                .read("SPY", Range::Year, 81 + RETAIN_SECONDS)
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn provider_rate_limit_keeps_a_stale_snapshot_without_starting_helper() {
        let directory = tempfile::tempdir().unwrap();
        let stale = decode(REPLY, now() - FRESH_SECONDS - 1, 5, 50).unwrap();
        Cache::open(directory.path())
            .unwrap()
            .write("SPY", Range::Year, &stale)
            .unwrap();
        let market = Market::new(directory.path().to_owned());
        market.provider.lock().unwrap().throttled_since = Some(Instant::now());
        let output = market.load("SPY", Range::Year, Priority::Startup, false);
        assert_eq!(output.provider_error, Some(MarketError::RateLimited));
        assert_eq!(output.series.unwrap().fetched_at, stale.fetched_at);
        assert!(market.provider.lock().unwrap().helper.is_none());
    }

    #[test]
    fn startup_can_use_fresh_disk_data_without_starting_helper() {
        let directory = tempfile::tempdir().unwrap();
        let series = decode(REPLY, now(), 5, 50).unwrap();
        Cache::open(directory.path())
            .unwrap()
            .write("SPY", Range::Year, &series)
            .unwrap();
        let market = Market::new(directory.path().to_owned());
        let output = market.load("spy", Range::Year, Priority::Startup, false);
        assert!(output.provider_error.is_none());
        assert_eq!(&*output.series.unwrap().bars, &*series.bars);
        assert!(market.provider.lock().unwrap().helper.is_none());
    }
}
