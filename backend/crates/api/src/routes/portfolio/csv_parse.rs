//! CSV exports from banks and brokers (3.7 "Importa"): a tolerant parser that turns the text into operations for
//! the import review. Pure: no database, the caller matches instruments and scores confidence.
//!
//! - delimiter: `;` or `,`, whichever appears more often (Italian banks use `;`)
//! - decimals: comma or point, voted from the numeric columns (`1.310,80` vs `1,684.00`); no vote → comma with `;`
//! - dates: `dd/mm/yyyy`, `dd-mm-yyyy`, `dd.mm.yyyy`, `dd/mm/yy`, `yyyy-mm-dd`, with any time part dropped
//! - columns by header synonyms in Italian and English; lines before the header (account details) are skipped
//! - operation type: acquisto/buy, vendita/sell, dividendo/dividend, cedola/interessi, commissioni, … ; missing →
//!   `buy`, flagged as inferred

use std::collections::BTreeMap;

use chrono::NaiveDate;
use rust_decimal::Decimal;
use serde::Serialize;

/// The columns the parser understands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Field {
    Date,
    Isin,
    Ticker,
    Name,
    Quantity,
    Price,
    Amount,
    Fees,
    Kind,
}

/// Normalised header synonyms, matched as whole words (first matching column wins).
const SYNONYMS: &[(Field, &[&str])] = &[
    (Field::Isin, &["isin", "codice isin"]),
    (Field::Ticker, &["ticker", "simbolo", "symbol", "codice titolo"]),
    (Field::Date, &["data operazione", "data esecuzione", "trade date", "data", "date", "datetime", "time"]),
    (Field::Kind, &["tipo operazione", "operazione", "tipo", "type", "action", "side", "segno", "causale"]),
    (
        Field::Name,
        &["descrizione", "description", "nome", "name", "titolo", "strumento", "instrument", "prodotto", "product"],
    ),
    (Field::Quantity, &["quantita", "quantity", "qty", "qta", "shares", "numero quote", "quote"]),
    (Field::Price, &["prezzo", "price", "corso", "prezzo unitario", "unit price"]),
    (Field::Amount, &["controvalore", "importo", "amount", "totale", "total", "valore", "value"]),
    (Field::Fees, &["commissioni", "commissione", "fees", "fee", "commission", "spese"]),
];

/// Operation words → transaction kind (matched on the normalised value, whole words).
const KINDS: &[(&str, &[&str])] = &[
    ("dividend", &["dividendo", "dividendi", "dividend", "dividends", "provento"]),
    ("interest", &["cedola", "cedole", "interessi", "interesse", "interest", "coupon"]),
    ("fee", &["commissione", "commissioni", "fee", "fees", "spese"]),
    ("tax", &["imposta", "imposte", "tassa", "tasse", "tax", "ritenuta"]),
    ("deposit", &["versamento", "deposito", "deposit", "bonifico in entrata"]),
    ("withdrawal", &["prelievo", "withdrawal", "bonifico in uscita"]),
    ("pac", &["pac", "piano di accumulo", "savings plan"]),
    ("sell", &["vendita", "vendi", "sell", "sale", "sold", "v"]),
    ("buy", &["acquisto", "acquista", "compra", "buy", "bought", "purchase", "sottoscrizione", "a"]),
];

const DATE_FORMATS: &[&str] = &["%d/%m/%Y", "%Y-%m-%d", "%d-%m-%Y", "%d.%m.%Y", "%d/%m/%y", "%Y/%m/%d"];

/// What the parser detected about the file (returned to the client for the review screen).
#[derive(Debug, Clone, Serialize, PartialEq, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = CsvDetection)]
pub struct Detection {
    #[schema(example = ";")]
    pub delimiter: String,
    pub decimal_comma: bool,
    /// The first date format that matched, in `strftime` notation.
    #[schema(value_type = Option<String>, example = "%d/%m/%Y")]
    pub date_format: Option<&'static str>,
    /// 1-based line of the header.
    pub header_line: usize,
    /// Field (`date`, `isin`, `ticker`, `name`, `quantity`, `price`, `amount`, `fees`, `kind`) → header it was read
    /// from.
    #[schema(value_type = Object, example = json!({ "date": "Data", "isin": "ISIN", "quantity": "Quantità" }))]
    pub columns: BTreeMap<Field, String>,
    pub unmapped_columns: Vec<String>,
}

/// One operation read from the file. Amounts keep the file's sign; the caller stores absolute values.
#[derive(Debug, Clone, PartialEq)]
pub struct CsvLine {
    /// 1-based line in the file.
    pub line: usize,
    /// `header → value` as read.
    pub fields: Vec<(String, String)>,
    pub date: Option<NaiveDate>,
    pub isin: Option<String>,
    pub ticker: Option<String>,
    pub name: Option<String>,
    pub quantity: Option<Decimal>,
    pub price: Option<Decimal>,
    pub amount: Option<Decimal>,
    pub fees: Option<Decimal>,
    pub kind: &'static str,
    /// Fields the parser filled in itself (`kind`, `quantity`, `date`).
    pub inferred: Vec<&'static str>,
    pub warnings: Vec<String>,
}

/// Lowercase, accents removed, punctuation as spaces, single spaces.
pub fn normalize(s: &str) -> String {
    let mapped: String = s
        .chars()
        .flat_map(char::to_lowercase)
        .map(|c| match c {
            'à' | 'á' | 'â' | 'ä' => 'a',
            'è' | 'é' | 'ê' | 'ë' => 'e',
            'ì' | 'í' | 'î' | 'ï' => 'i',
            'ò' | 'ó' | 'ô' | 'ö' => 'o',
            'ù' | 'ú' | 'û' | 'ü' => 'u',
            c if c.is_alphanumeric() => c,
            _ => ' ',
        })
        .collect();
    mapped.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn contains_words(haystack: &str, needle: &str) -> bool {
    format!(" {haystack} ").contains(&format!(" {needle} "))
}

/// Map header cells to fields: exact synonym matches first, then whole-word containment.
fn map_columns(headers: &[String]) -> BTreeMap<Field, usize> {
    let normalized: Vec<String> = headers.iter().map(|h| normalize(h)).collect();
    let mut out: BTreeMap<Field, usize> = BTreeMap::new();
    let mut taken = vec![false; headers.len()];
    for exact in [true, false] {
        for (field, synonyms) in SYNONYMS {
            if out.contains_key(field) {
                continue;
            }
            let found = synonyms.iter().find_map(|syn| {
                normalized.iter().enumerate().find_map(|(i, h)| {
                    let hit = if exact { h == syn } else { contains_words(h, syn) };
                    (hit && !taken[i]).then_some(i)
                })
            });
            if let Some(i) = found {
                taken[i] = true;
                out.insert(*field, i);
            }
        }
    }
    out
}

fn detect_delimiter(content: &str) -> u8 {
    let semicolons = content.matches(';').count();
    let commas = content.matches(',').count();
    if semicolons > 0 && semicolons >= commas { b';' } else { b',' }
}

/// Strip currency marks and spaces; `None` when nothing numeric is left.
fn clean_number(raw: &str) -> Option<String> {
    let s: String = raw
        .replace("EUR", "")
        .replace("eur", "")
        .chars()
        .filter(|c| !c.is_whitespace() && !matches!(c, '€' | '$' | '£' | '+' | '\''))
        .collect();
    (!s.is_empty() && s.chars().any(|c| c.is_ascii_digit())).then_some(s)
}

/// `Some(true)` = decimal comma, `Some(false)` = decimal point, `None` = can't tell (e.g. `1.234`, `10`).
fn decimal_vote(raw: &str) -> Option<bool> {
    let s = clean_number(raw)?;
    match (s.rfind(','), s.rfind('.')) {
        (Some(c), Some(p)) => Some(c > p),
        (Some(c), None) => (s.len() - c - 1 != 3).then_some(true),
        (None, Some(p)) => (s.len() - p - 1 != 3).then_some(false),
        (None, None) => None,
    }
}

/// Parse a number with the detected decimal separator; `(1.234,50)` is negative.
pub fn parse_number(raw: &str, decimal_comma: bool) -> Option<Decimal> {
    let mut s = clean_number(raw)?;
    let negative_parens = s.starts_with('(') && s.ends_with(')');
    if negative_parens {
        s = s[1..s.len() - 1].to_owned();
    }
    let s = if decimal_comma { s.replace('.', "").replace(',', ".") } else { s.replace(',', "") };
    let value: Decimal = s.parse().ok()?;
    Some(if negative_parens { -value } else { value })
}

/// Parse a date in any supported format (a time part is ignored); returns the format that matched.
pub fn parse_date(raw: &str) -> Option<(NaiveDate, &'static str)> {
    let day = raw.trim().split(|c: char| c.is_whitespace() || c == 'T').next()?;
    DATE_FORMATS.iter().find_map(|f| NaiveDate::parse_from_str(day, f).ok().map(|d| (d, *f)))
}

/// The transaction kind an operation cell describes.
pub fn parse_kind(raw: &str) -> Option<&'static str> {
    let v = normalize(raw);
    if v.is_empty() {
        return None;
    }
    KINDS.iter().find_map(|(kind, words)| words.iter().any(|w| contains_words(&v, w)).then_some(*kind))
}

/// Parse a CSV export. Fails when no header with at least two known columns is found.
pub fn parse(content: &str) -> Result<(Detection, Vec<CsvLine>), String> {
    let content = content.trim_start_matches('\u{feff}');
    let delimiter = detect_delimiter(content);
    let mut reader = csv::ReaderBuilder::new()
        .delimiter(delimiter)
        .has_headers(false)
        .flexible(true)
        .trim(csv::Trim::All)
        .from_reader(content.as_bytes());
    let mut records: Vec<(usize, Vec<String>)> = Vec::new();
    for record in reader.records() {
        let record = record.map_err(|e| format!("CSV non leggibile: {e}"))?;
        // The reader's own line counter skips blank lines, and its byte offset can sit before them: skip line
        // breaks from that offset, then count newlines up to the record's first byte.
        let line = record.position().map_or(records.len() + 1, |p| {
            let bytes = content.as_bytes();
            let mut start = (p.byte() as usize).min(bytes.len());
            while start < bytes.len() && matches!(bytes[start], b'\n' | b'\r') {
                start += 1;
            }
            bytes[..start].iter().filter(|b| **b == b'\n').count() + 1
        });
        records.push((line, record.iter().map(str::to_owned).collect()));
    }
    let header_index = records
        .iter()
        .position(|(_, cells)| map_columns(cells).len() >= 2)
        .ok_or("nessuna intestazione riconosciuta (servono almeno due colonne come data, ISIN, quantità, importo)")?;
    let (header_line, headers) = records[header_index].clone();
    let columns = map_columns(&headers);
    let data: Vec<&(usize, Vec<String>)> =
        records[header_index + 1..].iter().filter(|(_, cells)| cells.iter().any(|c| !c.trim().is_empty())).collect();

    let cell = |cells: &[String], field: Field| -> Option<String> {
        columns.get(&field).and_then(|i| cells.get(*i)).map(|c| c.trim().to_owned()).filter(|c| !c.is_empty())
    };
    let (mut comma, mut point) = (0, 0);
    for (_, cells) in &data {
        for field in [Field::Quantity, Field::Price, Field::Amount, Field::Fees] {
            match cell(cells, field).as_deref().and_then(decimal_vote) {
                Some(true) => comma += 1,
                Some(false) => point += 1,
                None => {}
            }
        }
    }
    let decimal_comma = if comma == point { delimiter == b';' } else { comma > point };

    let mut date_format = None;
    let mut lines = Vec::with_capacity(data.len());
    for (line, cells) in data {
        let mut warnings = Vec::new();
        let mut inferred = Vec::new();
        let mut number = |field: Field, label: &str| -> Option<Decimal> {
            let raw = cell(cells, field)?;
            let v = parse_number(&raw, decimal_comma);
            if v.is_none() {
                warnings.push(format!("{label} non leggibile: `{raw}`"));
            }
            v
        };
        let mut quantity = number(Field::Quantity, "quantità").map(|q| q.abs());
        let price = number(Field::Price, "prezzo").map(|p| p.abs());
        let amount = number(Field::Amount, "importo");
        let fees = number(Field::Fees, "commissioni").map(|f| f.abs());

        let date = match cell(cells, Field::Date) {
            Some(raw) => match parse_date(&raw) {
                Some((d, f)) => {
                    date_format.get_or_insert(f);
                    Some(d)
                }
                None => {
                    warnings.push(format!("data non leggibile: `{raw}`"));
                    None
                }
            },
            None => None,
        };
        if date.is_none() {
            inferred.push("date");
        }
        let kind = match cell(cells, Field::Kind) {
            Some(raw) => parse_kind(&raw).unwrap_or_else(|| {
                warnings.push(format!("operazione non riconosciuta: `{raw}`"));
                inferred.push("kind");
                "buy"
            }),
            None => {
                inferred.push("kind");
                // Without a type column: a negative amount is money out (a purchase), a positive one with units
                // is a sale only when the file says so, so default to a purchase.
                "buy"
            }
        };
        if quantity.is_none()
            && matches!(kind, "buy" | "sell" | "pac")
            && let (Some(a), Some(p)) = (amount, price)
            && p > Decimal::ZERO
        {
            quantity = Some((a.abs() / p).round_dp(8));
            inferred.push("quantity");
        }
        let isin = cell(cells, Field::Isin)
            .map(|s| s.to_uppercase())
            .filter(|s| s.len() == 12 && s.chars().all(|c| c.is_ascii_alphanumeric()));
        lines.push(CsvLine {
            line: *line,
            fields: headers.iter().cloned().zip(cells.iter().cloned()).collect(),
            date,
            isin,
            ticker: cell(cells, Field::Ticker).map(|s| s.to_uppercase()),
            name: cell(cells, Field::Name),
            quantity,
            price,
            amount,
            fees,
            kind,
            inferred,
            warnings,
        });
    }
    let mapped: Vec<usize> = columns.values().copied().collect();
    let detection = Detection {
        delimiter: (delimiter as char).to_string(),
        decimal_comma,
        date_format,
        header_line,
        unmapped_columns: headers
            .iter()
            .enumerate()
            .filter(|(i, h)| !mapped.contains(i) && !h.trim().is_empty())
            .map(|(_, h)| h.clone())
            .collect(),
        columns: columns.into_iter().map(|(f, i)| (f, headers[i].clone())).collect(),
    };
    Ok((detection, lines))
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_decimal::dec;

    const BANCA_IT: &str = include_str!("../../../tests/fixtures/csv/banca_it.csv");
    const BROKER_EN: &str = include_str!("../../../tests/fixtures/csv/broker_en.csv");
    const MESSY: &str = include_str!("../../../tests/fixtures/csv/messy.csv");

    fn d(y: i32, m: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, day).unwrap()
    }

    #[test]
    fn italian_bank_export_with_semicolons_and_decimal_commas() {
        let (det, lines) = parse(BANCA_IT).unwrap();
        assert_eq!(det.delimiter, ";");
        assert!(det.decimal_comma);
        assert_eq!(det.date_format, Some("%d/%m/%Y"));
        assert_eq!(det.header_line, 4);
        assert_eq!(det.columns[&Field::Date], "Data operazione");
        assert_eq!(det.columns[&Field::Quantity], "Quantità");
        assert_eq!(det.columns[&Field::Amount], "Controvalore");
        assert_eq!(det.unmapped_columns, vec!["Data valuta".to_owned()]);
        assert_eq!(lines.len(), 3);

        let buy = &lines[0];
        assert_eq!(buy.line, 5);
        assert_eq!(buy.date, Some(d(2026, 11, 3)));
        assert_eq!(buy.kind, "buy");
        assert_eq!(buy.isin.as_deref(), Some("IE00BK5BQT80"));
        assert_eq!(buy.quantity, Some(dec!(10)));
        assert_eq!(buy.price, Some(dec!(131.08)));
        assert_eq!(buy.amount, Some(dec!(1310.80)));
        assert_eq!(buy.fees, Some(dec!(2.95)));
        assert!(buy.inferred.is_empty() && buy.warnings.is_empty());
        assert_eq!(lines[1].kind, "sell");
        let dividend = &lines[2];
        assert_eq!(dividend.kind, "dividend");
        assert_eq!(dividend.quantity, None);
        assert_eq!(dividend.amount, Some(dec!(12.34)));
    }

    #[test]
    fn english_broker_export_with_quoted_thousands() {
        let (det, lines) = parse(BROKER_EN).unwrap();
        assert_eq!(det.delimiter, ",");
        assert!(!det.decimal_comma);
        assert_eq!(det.date_format, Some("%Y-%m-%d"));
        assert_eq!(det.columns[&Field::Price], "Price per share");
        assert_eq!(det.columns[&Field::Amount], "Total amount");
        assert_eq!(lines.len(), 3);
        assert_eq!(lines[0].kind, "buy");
        assert_eq!(lines[0].ticker.as_deref(), Some("VWCE"));
        assert_eq!(lines[0].quantity, Some(dec!(2.5)));
        assert_eq!(lines[1].kind, "sell");
        assert_eq!(lines[1].name.as_deref(), Some("Apple Inc, common"));
        assert_eq!(lines[1].amount, Some(dec!(1684.00)));
        assert_eq!(lines[1].fees, Some(dec!(0.50)));
        assert_eq!(lines[2].kind, "dividend");
        assert_eq!(lines[2].fees, None);
    }

    #[test]
    fn messy_export_with_missing_columns_is_inferred_and_flagged() {
        let (det, lines) = parse(MESSY).unwrap();
        assert_eq!(det.delimiter, ";");
        assert!(det.decimal_comma);
        assert_eq!(det.header_line, 1);
        assert!(!det.columns.contains_key(&Field::Kind));
        assert!(!det.columns.contains_key(&Field::Price));
        // Blank lines and empty rows are skipped.
        assert_eq!(lines.len(), 3);

        let btc = &lines[0];
        assert_eq!(btc.date, Some(d(2026, 9, 1)));
        assert_eq!(btc.ticker.as_deref(), Some("BTC"));
        assert_eq!(btc.amount, Some(dec!(-500.00)));
        assert_eq!(btc.quantity, Some(dec!(0.0055)));
        assert_eq!(btc.kind, "buy");
        assert_eq!(btc.inferred, vec!["kind"]);
        // Mixed date formats in one column still parse.
        assert_eq!(lines[1].date, Some(d(2026, 9, 1)));
        assert_eq!(lines[1].quantity, Some(dec!(0.1)));

        let garbage = &lines[2];
        assert_eq!(garbage.date, None);
        assert_eq!(garbage.amount, None);
        assert!(garbage.inferred.contains(&"date"));
        assert_eq!(garbage.warnings.len(), 2, "{:?}", garbage.warnings);
    }

    #[test]
    fn numbers_dates_and_kinds() {
        assert_eq!(parse_number("1.234,56 €", true), Some(dec!(1234.56)));
        assert_eq!(parse_number("1,234.56", false), Some(dec!(1234.56)));
        assert_eq!(parse_number("(12,50)", true), Some(dec!(-12.50)));
        assert_eq!(parse_number("EUR -3", false), Some(dec!(-3)));
        assert_eq!(parse_number("n/d", true), None);
        assert_eq!(decimal_vote("1.234"), None);
        assert_eq!(decimal_vote("0,5"), Some(true));
        assert_eq!(parse_date("31.12.2026").map(|(d, _)| d), Some(d(2026, 12, 31)));
        assert_eq!(parse_date("2026-12-31T09:00:00Z").map(|(d, _)| d), Some(d(2026, 12, 31)));
        assert_eq!(parse_kind("ACQUISTO TITOLI"), Some("buy"));
        assert_eq!(parse_kind("Limit sell"), Some("sell"));
        assert_eq!(parse_kind("Stacco cedola"), Some("interest"));
        assert_eq!(parse_kind("boh"), None);
        assert!(parse("solo testo\nsenza intestazione").is_err());
    }
}
