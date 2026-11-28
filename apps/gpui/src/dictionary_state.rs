use crate::{backup::create_private_directory, dictionary::Dictionary};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeSet,
    fs::File,
    io::{self, Read, Write},
    path::Path,
};

const FILE: &str = "dictionary-v1.json";
const MAX_BYTES: u64 = 128 * 1024;

#[derive(Clone, Deserialize, Serialize)]
pub struct DictionaryState {
    version: u32,
    pub selected: Option<String>,
    pub category: Option<String>,
    pub saved: BTreeSet<String>,
    pub recent: Vec<String>,
}

impl Default for DictionaryState {
    fn default() -> Self {
        Self {
            version: 1,
            selected: Some("relative-strength-index".into()),
            category: Some("Technical Indicators".into()),
            saved: BTreeSet::new(),
            recent: Vec::new(),
        }
    }
}

impl DictionaryState {
    pub fn load(directory: &Path) -> io::Result<Self> {
        let file = match File::open(directory.join(FILE)) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Self::default()),
            Err(error) => return Err(error),
        };
        let mut bytes = Vec::new();
        file.take(MAX_BYTES + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 > MAX_BYTES {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Dictionary state exceeds its size limit.",
            ));
        }
        let state: Self = serde_json::from_slice(&bytes)?;
        if state.version != 1 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Unsupported Dictionary state.",
            ));
        }
        Ok(state)
    }

    pub fn restrict_to_catalog(&mut self, dictionary: &Dictionary) {
        let categories = dictionary.categories();
        let valid = |id: &str| dictionary.index_of(id).is_some();
        self.saved.retain(|id| valid(id));
        let mut seen = BTreeSet::new();
        self.recent
            .retain(|id| valid(id) && seen.insert(id.clone()));
        self.recent.truncate(8);
        self.selected = self.selected.take().filter(|id| valid(id));
        self.category = self
            .category
            .take()
            .filter(|category| categories.contains(category));
    }

    pub fn visit(&mut self, id: &str) {
        self.selected = Some(id.into());
        self.recent.retain(|recent| recent != id);
        self.recent.insert(0, id.into());
        self.recent.truncate(8);
    }

    pub fn save(&self, directory: &Path) -> io::Result<()> {
        create_private_directory(directory)?;
        let mut staged = tempfile::NamedTempFile::new_in(directory)?;
        serde_json::to_writer(&mut staged, self)?;
        staged.write_all(b"\n")?;
        staged.as_file().sync_all()?;
        staged.persist(directory.join(FILE))?;
        #[cfg(unix)]
        File::open(directory)?.sync_all()?;
        Ok(())
    }
}

/// Serializes snapshots off the UI thread, and drains before the app releases its instance lock.
pub struct Writer {
    sender: Option<std::sync::mpsc::Sender<DictionaryState>>,
    worker: Option<std::thread::JoinHandle<()>>,
    error: std::sync::Arc<std::sync::atomic::AtomicBool>,
}

impl Writer {
    pub fn start(directory: std::path::PathBuf) -> Self {
        use std::sync::{
            Arc,
            atomic::{AtomicBool, Ordering},
            mpsc,
        };
        let (sender, receiver) = mpsc::channel::<DictionaryState>();
        let error = Arc::new(AtomicBool::new(false));
        let status = Arc::clone(&error);
        let worker = std::thread::spawn(move || {
            while let Ok(first) = receiver.recv() {
                let snapshot = receiver.try_iter().last().unwrap_or(first);
                status.store(snapshot.save(&directory).is_err(), Ordering::Release);
            }
        });
        Self {
            sender: Some(sender),
            worker: Some(worker),
            error,
        }
    }

    pub fn enqueue(&self, snapshot: &DictionaryState) {
        if let Some(sender) = &self.sender {
            let _ = sender.send(snapshot.clone());
        }
    }

    pub fn failed(&self) -> bool {
        self.error.load(std::sync::atomic::Ordering::Acquire)
    }
}

impl Drop for Writer {
    fn drop(&mut self) {
        drop(self.sender.take());
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reopens_saved_terms_and_recent_order_and_discards_unknown_ids() {
        let directory = tempfile::tempdir().unwrap();
        let mut state = DictionaryState::default();
        state
            .saved
            .extend(["relative-strength-index".into(), "obsolete".into()]);
        state.visit("accumulation");
        state.visit("relative-strength-index");
        state.visit("obsolete");
        state.save(directory.path()).unwrap();
        let mut read = DictionaryState::load(directory.path()).unwrap();
        read.restrict_to_catalog(&Dictionary::load().unwrap());
        assert!(read.selected.is_none());
        assert_eq!(
            read.saved,
            BTreeSet::from(["relative-strength-index".into()])
        );
        assert_eq!(read.recent, ["relative-strength-index", "accumulation"]);
    }
}
