//! A private checklist belongs to the project, never its shareable brief.
//! Dates are calendar days in the selected zone, with no midnight conversion.
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Task {
    pub id: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub due: Option<String>,
    pub done: bool,
}

fn valid_day(value: &str) -> bool {
    if value.len() != 10
        || !value.bytes().enumerate().all(|(i, b)| match i {
            4 | 7 => b == b'-',
            _ => b.is_ascii_digit(),
        })
    {
        return false;
    }
    let year = value[..4].parse::<u32>().unwrap_or_default();
    let month = value[5..7].parse::<u32>().unwrap_or_default();
    let day = value[8..].parse::<u32>().unwrap_or_default();
    let days = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if year.is_multiple_of(400) || (year.is_multiple_of(4) && !year.is_multiple_of(100)) => {
            29
        }
        2 => 28,
        _ => return false,
    };
    year >= 1000 && (1..=days).contains(&day)
}

pub(super) fn validate(tasks: &[Task]) -> Result<(), String> {
    if tasks.len() > 512 {
        return Err("A project can hold up to 512 tasks.".into());
    }
    let mut ids = HashSet::new();
    for task in tasks {
        if task.id.len() != 24
            || !task.id.bytes().all(|b| b.is_ascii_hexdigit())
            || !ids.insert(&task.id)
            || task.title.trim().is_empty()
            || task.title.chars().count() > 500
            || task.title.chars().any(char::is_control)
        {
            return Err("Check the task name. Use one line of up to 500 characters.".into());
        }
        if task.due.as_deref().is_some_and(|s| !valid_day(s)) {
            return Err("Enter a real due date in YYYY-MM-DD format or leave it blank.".into());
        }
    }
    Ok(())
}
