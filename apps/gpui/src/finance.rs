use crate::backup::SavedNumber;
use serde::{Deserialize, Serialize};
use serde_json::value::{RawValue, to_raw_value};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{File, OpenOptions},
    io::{self, Read, Write},
    path::Path,
};

const FILE: &str = "personal-finance-v1.json";
const MAX_BYTES: u64 = 16 * 1024 * 1024;
const ORIGIN: &str = "_nativeFinanceOrigin";
const EMPTY_BOOK: &str = r#"{"cash":[],"debt":[],"recurringBills":[],"totalsCurrency":"SGD",
    "goal":{"title":"Net Worth Goal","targetAmount":0,"currency":"SGD"}}"#;
type RawObject = BTreeMap<String, Box<RawValue>>;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FinanceBook {
    pub cash: Vec<FinanceEntry>,
    pub debt: Vec<FinanceEntry>,
    pub recurring_bills: Vec<RecurringBill>,
    pub goal: Goal,
    #[serde(default)]
    pub totals_currency: Currency,
}

#[derive(Deserialize)]
pub struct FinanceEntry {
    pub id: String,
    pub desc: String,
    pub amount: SavedNumber,
}

#[derive(Deserialize)]
pub struct RecurringBill {
    pub id: String,
    pub desc: String,
    pub amount: SavedNumber,
    pub currency: Currency,
    pub frequency: Frequency,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Goal {
    pub title: String,
    pub target_amount: SavedNumber,
    pub currency: Currency,
}

#[derive(Clone, Copy, Default, Deserialize, Eq, PartialEq, Serialize)]
pub enum Currency {
    #[default]
    #[serde(rename = "SGD")]
    Sgd,
    #[serde(rename = "USD")]
    Usd,
}

impl Currency {
    pub const fn label(&self) -> &'static str {
        match self {
            Self::Sgd => "SGD",
            Self::Usd => "USD",
        }
    }
}

#[derive(Clone, Copy, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Frequency {
    Monthly,
    Yearly,
}

impl Frequency {
    pub const fn label(&self) -> &'static str {
        match self {
            Self::Monthly => "Monthly",
            Self::Yearly => "Yearly",
        }
    }
}

fn read_document(directory: &Path) -> Result<Option<RawObject>, &'static str> {
    let error = "The local finance book could not be read.";
    let file = match File::open(directory.join(FILE)) {
        Ok(file) => file,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(error),
    };
    let mut content = Vec::new();
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut content)
        .map_err(|_| error)?;
    if content.len() as u64 > MAX_BYTES {
        return Err(error);
    }
    serde_json::from_slice(&content)
        .map(Some)
        .map_err(|_| error)
}

fn parse(document: &RawObject) -> Result<FinanceBook, &'static str> {
    // Interpret the typed view from the preserved raw field values.
    let encoded = serde_json::to_vec(document).map_err(|_| "Could not read the finance fields.")?;
    serde_json::from_slice(&encoded).map_err(|_| "The finance book contains unreadable records.")
}

fn current_document(
    directory: &Path,
    archive: Option<&RawValue>,
) -> Result<RawObject, &'static str> {
    let local = read_document(directory)?;
    let parse_archive = |raw: &RawValue| {
        serde_json::from_str::<RawObject>(raw.get())
            .map_err(|_| "The archived finance book could not be read.")
    };
    match (local, archive) {
        (Some(local), Some(archive)) if is_new_profile(&local) => {
            merge_into_archive(parse_archive(archive)?, local)
        }
        (Some(local), _) => Ok(local),
        (None, Some(raw)) => parse_archive(raw),
        (None, None) => {
            let mut document = serde_json::from_str(EMPTY_BOOK)
                .map_err(|_| "Could not read the empty finance book.")?;
            replace_field(&mut document, ORIGIN, "empty")?;
            Ok(document)
        }
    }
}

fn is_new_profile(document: &RawObject) -> bool {
    document
        .get(ORIGIN)
        .is_some_and(|raw| matches!(raw.get(), r#""empty""# | r#""emptyWithGoal""#))
}

fn merge_into_archive(mut archive: RawObject, local: RawObject) -> Result<RawObject, &'static str> {
    // These books diverged before the one-time Electron import. Copy the archive
    // fields as the base, and carry over each local record exactly as saved.
    parse(&archive)?;
    parse(&local)?;
    for kind in [RowKind::Cash, RowKind::Debt, RowKind::Bill] {
        let key = kind.key();
        let mut rows: Vec<Box<RawValue>> =
            serde_json::from_str(archive[key].get()).map_err(|_| WRITE_ERROR)?;
        let local_rows: Vec<Box<RawValue>> =
            serde_json::from_str(local[key].get()).map_err(|_| WRITE_ERROR)?;
        let mut ids = BTreeSet::new();
        for row in rows.iter().chain(&local_rows) {
            let row: Identity = serde_json::from_str(row.get()).map_err(|_| WRITE_ERROR)?;
            if !ids.insert(row.id) {
                return Err("The archived and local finance records have conflicting IDs.");
            }
        }
        rows.extend(local_rows);
        replace_field(&mut archive, key, &rows)?;
    }
    if local
        .get(ORIGIN)
        .is_some_and(|raw| raw.get() == r#""emptyWithGoal""#)
    {
        archive.insert("goal".into(), local["goal"].clone());
    }
    // The next mutation writes a single merged book that already includes the archive.
    archive.remove(ORIGIN);
    Ok(archive)
}

pub fn load(directory: &Path, archive: Option<&RawValue>) -> Result<FinanceBook, &'static str> {
    parse(&current_document(directory, archive)?)
}

pub struct GoalEdit {
    pub title: String,
    pub amount: String,
    pub currency: Currency,
}

impl GoalEdit {
    pub fn validate(&self) -> Result<(), &'static str> {
        let title = self.title.trim();
        if title.is_empty() || title.encode_utf16().count() > 64 {
            return Err("Use a goal title of 1–64 characters.");
        }
        validate_amount(&self.amount)
    }
}

fn validate_amount(value: &str) -> Result<(), &'static str> {
    let value = value.trim();
    if value.len() > 64
        || !serde_json::from_str::<f64>(value)
            .is_ok_and(|amount| amount.is_finite() && amount >= 0.0)
    {
        return Err("Enter a non-negative amount.");
    }
    Ok(())
}

#[derive(Clone, Copy, Eq, PartialEq)]
pub enum RowKind {
    Cash,
    Debt,
    Bill,
}

impl RowKind {
    const fn key(self) -> &'static str {
        match self {
            Self::Cash => "cash",
            Self::Debt => "debt",
            Self::Bill => "recurringBills",
        }
    }
}

pub struct RowEdit {
    pub kind: RowKind,
    pub id: Option<String>,
    pub description: String,
    pub amount: String,
    pub currency: Currency,
    pub frequency: Frequency,
}

impl RowEdit {
    pub fn validate(&self) -> Result<(), &'static str> {
        if !(1..=80).contains(&self.description.trim().encode_utf16().count()) {
            return Err("Use a description of 1–80 characters.");
        }
        validate_amount(&self.amount)
    }
}

pub enum Edit {
    Goal(GoalEdit),
    SaveRow(RowEdit),
    RemoveRow { kind: RowKind, id: String },
}

impl Edit {
    pub fn validate(&self) -> Result<(), &'static str> {
        match self {
            Self::Goal(edit) => edit.validate(),
            Self::SaveRow(edit) => edit.validate(),
            Self::RemoveRow { .. } => Ok(()),
        }
    }
}

const WRITE_ERROR: &str = "Could not save the local finance book.";

fn replace_field<T: Serialize + ?Sized>(
    map: &mut RawObject,
    key: &str,
    value: &T,
) -> Result<(), &'static str> {
    map.insert(
        key.to_owned(),
        to_raw_value(value).map_err(|_| WRITE_ERROR)?,
    );
    Ok(())
}

fn replace_number(map: &mut RawObject, key: &str, value: &str) -> Result<(), &'static str> {
    map.insert(
        key.to_owned(),
        RawValue::from_string(value.trim().to_owned()).map_err(|_| WRITE_ERROR)?,
    );
    Ok(())
}

#[derive(Deserialize)]
struct Identity {
    id: String,
}

fn find_row(rows: &[Box<RawValue>], id: &str) -> Result<usize, &'static str> {
    let mut matches = rows.iter().enumerate().filter_map(|(index, row)| {
        let row = serde_json::from_str::<Identity>(row.get()).ok()?;
        (row.id == id).then_some(index)
    });
    match (matches.next(), matches.next()) {
        (Some(index), None) => Ok(index),
        _ => Err("The finance record is missing or its ID is ambiguous."),
    }
}

fn apply_rows(document: &mut RawObject, kind: RowKind, edit: Edit) -> Result<(), &'static str> {
    let key = kind.key();
    let mut rows: Vec<Box<RawValue>> =
        serde_json::from_str(document[key].get()).map_err(|_| WRITE_ERROR)?;
    match edit {
        Edit::SaveRow(edit) => {
            let index = edit
                .id
                .as_deref()
                .map(|id| find_row(&rows, id))
                .transpose()?;
            let mut row = if let Some(index) = index {
                serde_json::from_str(rows[index].get()).map_err(|_| WRITE_ERROR)?
            } else {
                if rows.len() >= 40 {
                    return Err("A maximum of 40 finance records per section is supported.");
                }
                let mut row = RawObject::new();
                replace_field(&mut row, "id", &uuid::Uuid::new_v4().to_string())?;
                row
            };
            replace_field(&mut row, "desc", edit.description.trim())?;
            replace_number(&mut row, "amount", &edit.amount)?;
            if kind == RowKind::Bill {
                replace_field(&mut row, "currency", &edit.currency)?;
                replace_field(&mut row, "frequency", &edit.frequency)?;
            }
            let row = to_raw_value(&row).map_err(|_| WRITE_ERROR)?;
            match index {
                Some(index) => rows[index] = row,
                None => rows.push(row),
            }
        }
        Edit::RemoveRow { id, .. } => {
            let index = find_row(&rows, &id)?;
            rows.remove(index);
        }
        Edit::Goal(_) => unreachable!("goal edits have their own document field"),
    }
    replace_field(document, key, &rows)
}

pub fn save(
    directory: &Path,
    archive: Option<&RawValue>,
    edit: Edit,
) -> Result<FinanceBook, &'static str> {
    edit.validate()?;
    crate::backup::create_private_directory(directory).map_err(|_| WRITE_ERROR)?;
    let lock = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(directory.join("personal-finance.lock"))
        .map_err(|_| WRITE_ERROR)?;
    lock.try_lock()
        .map_err(|_| "The finance book is busy. Try again.")?;
    let mut document = current_document(directory, archive)?;
    parse(&document)?;
    match edit {
        Edit::Goal(edit) => {
            let mut goal = serde_json::from_str::<RawObject>(document["goal"].get())
                .map_err(|_| WRITE_ERROR)?;
            replace_field(&mut goal, "title", edit.title.trim())?;
            replace_number(&mut goal, "targetAmount", &edit.amount)?;
            replace_field(&mut goal, "currency", &edit.currency)?;
            replace_field(&mut document, "goal", &goal)?;
            if is_new_profile(&document) {
                replace_field(&mut document, ORIGIN, "emptyWithGoal")?;
            }
        }
        Edit::SaveRow(RowEdit { kind, .. }) | Edit::RemoveRow { kind, .. } => {
            apply_rows(&mut document, kind, edit)?;
        }
    }
    let error = WRITE_ERROR;
    let result = parse(&document)?;
    let bytes = serde_json::to_vec(&document).map_err(|_| error)?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err("The local finance book exceeds its file size limit.");
    }
    let mut staged = tempfile::NamedTempFile::new_in(directory).map_err(|_| error)?;
    staged.write_all(&bytes).map_err(|_| error)?;
    staged.as_file().sync_all().map_err(|_| error)?;
    staged.persist(directory.join(FILE)).map_err(|_| error)?;
    #[cfg(unix)]
    File::open(directory)
        .and_then(|dir| dir.sync_all())
        .map_err(|_| error)?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::value::RawValue;

    fn export() -> Box<RawValue> {
        let backup: std::collections::BTreeMap<String, Box<RawValue>> =
            serde_json::from_str(include_str!("../../../fixtures/demo-user-data.json")).unwrap();
        let records: std::collections::BTreeMap<String, Box<RawValue>> =
            serde_json::from_str(backup["userData"].get()).unwrap();
        records["personalFinance"].clone()
    }

    #[test]
    fn uses_exact_recorded_amounts_and_original_currencies() {
        let archive = export();
        let book: FinanceBook = serde_json::from_str(archive.get()).unwrap();
        assert_eq!(book.cash[0].amount.as_str(), "2150");
        assert_eq!(book.debt[0].amount.as_str(), "485.5");
        assert_eq!(book.recurring_bills[2].currency.label(), "USD");
        assert_eq!(book.recurring_bills[2].frequency.label(), "Yearly");
        assert_eq!(book.goal.target_amount.as_str(), "18000");
    }
    #[test]
    fn goal_edits_preserve_other_record_bytes_and_refuse_corrupt_books() {
        let directory = tempfile::tempdir().unwrap();
        let archive = export();
        let document: RawObject = serde_json::from_str(archive.get()).unwrap();
        let edit = || GoalEdit {
            title: "New target".into(),
            amount: "123.4500".into(),
            currency: Currency::Usd,
        };
        let updated = save(directory.path(), Some(&archive), Edit::Goal(edit())).unwrap();
        assert_eq!(updated.goal.target_amount.as_str(), "123.4500");
        assert_eq!(
            load(directory.path(), None).unwrap().goal.title,
            "New target"
        );
        let saved = std::fs::read_to_string(directory.path().join(FILE)).unwrap();
        let saved_document: RawObject = serde_json::from_str(&saved).unwrap();
        for key in ["cash", "debt", "recurringBills", "totalsCurrency"] {
            assert_eq!(saved_document[key].get(), document[key].get());
        }
        std::fs::write(directory.path().join(FILE), b"malformed").unwrap();
        assert!(save(directory.path(), Some(&archive), Edit::Goal(edit())).is_err());
        assert_eq!(
            std::fs::read(directory.path().join(FILE)).unwrap(),
            b"malformed"
        );
    }
    #[test]
    fn native_bill_edits_preserve_other_rows_and_support_removal() {
        let directory = tempfile::tempdir().unwrap();
        let archive = export();
        let edit = |id, amount: &str| {
            Edit::SaveRow(RowEdit {
                kind: RowKind::Bill,
                id,
                description: "Utility bill".into(),
                amount: amount.into(),
                currency: Currency::Usd,
                frequency: Frequency::Yearly,
            })
        };
        let updated = save(directory.path(), Some(&archive), edit(None, "123.4500")).unwrap();
        assert_eq!(updated.recurring_bills.len(), 4);
        let id = updated.recurring_bills[3].id.clone();
        assert_eq!(updated.recurring_bills[3].amount.as_str(), "123.4500");
        let edited = save(directory.path(), None, edit(Some(id.clone()), "31.001")).unwrap();
        assert_eq!(edited.recurring_bills[3].amount.as_str(), "31.001");
        assert!(
            save(
                directory.path(),
                None,
                edit(Some("missing-id".into()), "50")
            )
            .is_err()
        );
        let removed = save(
            directory.path(),
            None,
            Edit::RemoveRow {
                kind: RowKind::Bill,
                id,
            },
        )
        .unwrap();
        assert_eq!(removed.recurring_bills.len(), 3);
        assert_eq!(removed.cash[0].amount.as_str(), "2150");
        let original: RawObject = serde_json::from_str(archive.get()).unwrap();
        let current = read_document(directory.path()).unwrap().unwrap();
        assert_eq!(current["cash"].get(), original["cash"].get());
    }

    #[test]
    fn an_empty_native_profile_can_add_a_cash_record_without_importing() {
        let directory = tempfile::tempdir().unwrap();
        let book = load(directory.path(), None).unwrap();
        assert!(book.cash.is_empty());
        let book = save(
            directory.path(),
            None,
            Edit::SaveRow(RowEdit {
                kind: RowKind::Cash,
                id: None,
                description: "Savings".into(),
                amount: "0.50".into(),
                currency: Currency::Sgd,
                frequency: Frequency::Monthly,
            }),
        )
        .unwrap();
        assert_eq!(book.cash[0].amount.as_str(), "0.50");
        assert!(book.debt.is_empty());
    }
    #[test]
    fn later_import_keeps_both_books_and_does_not_resurrect_removed_records() {
        let directory = tempfile::tempdir().unwrap();
        let archive = export();
        save(
            directory.path(),
            None,
            Edit::SaveRow(RowEdit {
                kind: RowKind::Cash,
                id: None,
                description: "Native savings".into(),
                amount: "14.0500".into(),
                currency: Currency::Sgd,
                frequency: Frequency::Monthly,
            }),
        )
        .unwrap();
        let merged = load(directory.path(), Some(&archive)).unwrap();
        assert_eq!(merged.cash.len(), 3);
        assert_eq!(merged.cash[2].amount.as_str(), "14.0500");
        assert_eq!(merged.goal.target_amount.as_str(), "18000");
        let archived_id = merged.cash[0].id.clone();
        save(
            directory.path(),
            Some(&archive),
            Edit::RemoveRow {
                kind: RowKind::Cash,
                id: archived_id,
            },
        )
        .unwrap();
        let reopened = load(directory.path(), Some(&archive)).unwrap();
        assert_eq!(reopened.cash.len(), 2);
        assert_eq!(reopened.cash[1].desc, "Native savings");
        assert!(!is_new_profile(
            &read_document(directory.path()).unwrap().unwrap()
        ));
    }
}
