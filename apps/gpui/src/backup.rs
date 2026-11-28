use directories::ProjectDirs;
use serde::Deserialize;
use serde_json::value::RawValue;
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, DirBuilder, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
};

const BACKUP_FILE: &str = "electron-backup.json";
const MAX_BYTES: u64 = 128 * 1024 * 1024;

type Result<T> = std::result::Result<T, String>;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Backup {
    app: String,
    version: u32,
    pub exported_at: String,
    pub user_data: UserData,
    // Opaque sections are archived verbatim, pending their respective ports.
    settings: BTreeMap<String, Box<RawValue>>,
    cards: BTreeMap<String, Box<RawValue>>,
    articles: Articles,
}

#[derive(Deserialize)]
struct Articles {
    articles: Vec<Box<RawValue>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserData {
    version: u32,
    pub active_id: Option<String>,
    pub order: Vec<String>,
    pub portfolios: BTreeMap<String, Portfolio>,
    pub personal_finance: Option<Box<RawValue>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Portfolio {
    pub id: String,
    pub name: String,
    pub tickers: Vec<String>,
    pub holdings: BTreeMap<String, Holding>,
    pub cash_balance: SavedNumber,
    pub margin_debt: SavedNumber,
    pub options: Vec<Box<RawValue>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Holding {
    ticker: String,
    pub shares: SavedNumber,
    pub avg_price: SavedNumber,
    pub include_in_weight: bool,
}

#[derive(Deserialize)]
#[serde(try_from = "Box<RawValue>")]
pub struct SavedNumber(Box<RawValue>);

impl SavedNumber {
    pub fn as_str(&self) -> &str {
        self.0.get()
    }
}

impl TryFrom<Box<RawValue>> for SavedNumber {
    type Error = &'static str;

    fn try_from(raw: Box<RawValue>) -> std::result::Result<Self, Self::Error> {
        match serde_json::from_str::<f64>(raw.get()) {
            Ok(number) if number.is_finite() => Ok(Self(raw)),
            _ => Err("expected a finite JSON number"),
        }
    }
}

impl Backup {
    pub fn article_records(&self) -> &[Box<RawValue>] {
        &self.articles.articles
    }

    pub fn counts(&self) -> [(usize, &'static str); 5] {
        let portfolios = &self.user_data.portfolios;
        [
            (portfolios.len(), "Portfolios"),
            (
                portfolios.values().map(|p| p.holdings.len()).sum(),
                "Holdings",
            ),
            (
                portfolios.values().map(|p| p.options.len()).sum(),
                "Option records archived",
            ),
            (self.articles.articles.len(), "Articles archived"),
            (
                self.cards.len() + self.settings.len(),
                "Card and settings fields archived",
            ),
        ]
    }
}

pub fn data_directory() -> Result<PathBuf> {
    ProjectDirs::from("", "", "BudgetTerminalGpui")
        .map(|dirs| dirs.data_local_dir().to_owned())
        .ok_or_else(|| "Could not locate the native app data directory.".into())
}

fn read_limited(file: File) -> io::Result<Vec<u8>> {
    let metadata = file.metadata()?;
    if !metadata.is_file() || metadata.len() > MAX_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "expected a backup file of at most 128 MiB",
        ));
    }
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "backup exceeds 128 MiB",
        ));
    }
    Ok(bytes)
}

fn decode(bytes: &[u8]) -> Result<Backup> {
    let backup: Backup = serde_json::from_slice(bytes).map_err(|error| {
        format!(
            "Unreadable backup fields at line {}, column {}.",
            error.line(),
            error.column()
        )
    })?;
    if backup.app != "budget-terminal-electron"
        || backup.version != 1
        || !matches!(backup.user_data.version, 1 | 2)
    {
        return Err("Unsupported Electron backup format.".into());
    }
    let data = &backup.user_data;
    let order: BTreeSet<_> = data.order.iter().collect();
    if order.len() != data.order.len()
        || order.into_iter().ne(data.portfolios.keys())
        || data
            .active_id
            .as_ref()
            .is_some_and(|id| !data.portfolios.contains_key(id))
    {
        return Err("The backup contains inconsistent portfolio references.".into());
    }
    for (id, portfolio) in &data.portfolios {
        let tickers: BTreeSet<_> = portfolio.tickers.iter().collect();
        if *id != portfolio.id
            || tickers.len() != portfolio.tickers.len()
            || portfolio
                .holdings
                .iter()
                .any(|(ticker, holding)| *ticker != holding.ticker || !tickers.contains(ticker))
        {
            return Err("The backup contains inconsistent holding references.".into());
        }
    }
    Ok(backup)
}

pub fn load(directory: &Path) -> Result<Option<Backup>> {
    match File::open(directory.join(BACKUP_FILE)) {
        Ok(file) => decode(&read_limited(file).map_err(|error| error.to_string())?).map(Some),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!(
            "Could not read the native archive ({:?}).",
            error.kind()
        )),
    }
}

pub fn create_private_directory(directory: &Path) -> io::Result<()> {
    let mut builder = DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(directory)
}

pub fn import(directory: &Path, source: &Path) -> Result<Backup> {
    // Work only with a separately exported backup. The live Electron profile is
    // never searched or locked, and no private path or JSON value enters errors.
    if !fs::metadata(source).is_ok_and(|metadata| metadata.is_file()) {
        return Err("Select an Electron backup file.".into());
    }
    let file = File::open(source)
        .map_err(|error| format!("Could not open the selected backup ({:?}).", error.kind()))?;
    let bytes = read_limited(file)
        .map_err(|error| format!("Could not read the selected backup ({:?}).", error.kind()))?;
    let backup = decode(&bytes)?;
    let write_error =
        |error: io::Error| format!("Could not save the native archive ({:?}).", error.kind());
    create_private_directory(directory).map_err(write_error)?;
    let target = directory.join(BACKUP_FILE);
    let staged = tempfile::NamedTempFile::new_in(directory).map_err(write_error)?;
    let mut writer = staged.as_file();
    writer.write_all(&bytes).map_err(write_error)?;
    writer.sync_all().map_err(write_error)?;
    match staged.persist_noclobber(&target) {
        Ok(_) => {}
        Err(error) if error.error.kind() == io::ErrorKind::AlreadyExists => {
            let same = File::open(target)
                .and_then(read_limited)
                .is_ok_and(|stored| stored == bytes);
            if !same {
                return Err("A different native archive already exists. Move it to a private backup location before importing again.".into());
            }
        }
        Err(error) => return Err(write_error(error.error)),
    }
    #[cfg(unix)]
    File::open(directory)
        .and_then(|dir| dir.sync_all())
        .map_err(write_error)?;
    Ok(backup)
}

#[cfg(test)]
mod tests {
    use super::*;

    const DEMO: &str = include_str!("../../../fixtures/demo-user-data.json");

    fn export() -> String {
        DEMO.replacen(
            '{',
            r#"{"app":"budget-terminal-electron","exportedAt":"2026-11-28T00:00:00.000Z","#,
            1,
        )
        .replacen("198.5", "198.5000", 1)
    }

    #[test]
    fn exact_bytes_and_number_spelling_survive_import_and_reopen() {
        let temp = tempfile::tempdir().unwrap();
        let source = temp.path().join("export.json");
        let native = temp.path().join("native");
        let bytes = export();
        fs::write(&source, &bytes).unwrap();
        let first = import(&native, &source).unwrap();
        assert_eq!(first.counts()[..2], [(2, "Portfolios"), (7, "Holdings")]);
        assert_eq!(fs::read_to_string(native.join(BACKUP_FILE)).unwrap(), bytes);
        assert_eq!(fs::read_to_string(&source).unwrap(), bytes);
        import(&native, &source).unwrap();
        let reopened = load(&native).unwrap().unwrap();
        assert_eq!(
            reopened.user_data.portfolios["portfolio_1"].holdings["AAPL"]
                .avg_price
                .as_str(),
            "198.5000"
        );
    }

    #[test]
    fn malformed_future_and_conflicting_archives_cannot_replace_anything() {
        let temp = tempfile::tempdir().unwrap();
        let source = temp.path().join("export.json");
        let native = temp.path().join("native");
        let good = export();
        for bad in [
            good.replace("\"version\": 1", "\"version\": 99"),
            good.replace("198.5000", "\"198.5000\""),
            good[..good.len() / 2].into(),
        ] {
            fs::write(&source, &bad).unwrap();
            assert!(import(&native, &source).is_err());
            assert_eq!(fs::read_to_string(&source).unwrap(), bad);
            assert!(load(&native).unwrap().is_none());
        }
        fs::write(&source, &good).unwrap();
        import(&native, &source).unwrap();
        fs::write(&source, good.replace("198.5000", "200")).unwrap();
        assert!(import(&native, &source).is_err());
        assert_eq!(fs::read_to_string(native.join(BACKUP_FILE)).unwrap(), good);
    }
}
