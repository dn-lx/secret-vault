//! Turns the "Secrets" entries into .env text. The result is NOT encrypted.

use crate::vault::{Entry, SECRET};
use std::collections::HashSet;

pub fn variable_name(entry_name: &str) -> String {
    let mut name = String::new();
    for c in entry_name.chars() {
        if c.is_ascii_alphanumeric() {
            name.push(c.to_ascii_uppercase());
        } else if !name.is_empty() && !name.ends_with('_') {
            name.push('_');
        }
    }
    let name = name.trim_end_matches('_');
    match name.chars().next() {
        None => "KEY".into(),
        Some(c) if c.is_ascii_digit() => format!("_{name}"),
        Some(_) => name.into(),
    }
}

/// Single quotes keep the value literal; double quotes are used only when that is impossible.
fn quote(value: &str) -> String {
    if !value.contains(['\'', '\n', '\r']) {
        return format!("'{value}'");
    }
    let escaped = value.replace('\\', "\\\\").replace('"', "\\\"").replace('\r', "").replace('\n', "\\n");
    format!("\"{escaped}\"")
}

pub fn build(entries: &[Entry]) -> String {
    let mut secrets: Vec<&Entry> = entries.iter().filter(|e| e.kind == SECRET).collect();
    secrets.sort_by_key(|e| e.name.to_lowercase());
    let mut text = String::from("# Exported from Secret Vault. This file is NOT encrypted. Do not commit or share it.\n");
    let mut used = HashSet::new();
    for entry in secrets {
        let base = variable_name(&entry.name);
        let mut name = base.clone();
        let mut n = 2;
        while !used.insert(name.clone()) {
            name = format!("{base}_{n}");
            n += 1;
        }
        text.push_str(&format!("{name}={}\n", quote(&entry.secret)));
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::PASSWORD;

    fn entry(name: &str, kind: &str, secret: &str) -> Entry {
        Entry { name: name.into(), kind: kind.into(), secret: secret.into(), ..Entry::default() }
    }

    #[test]
    fn exports_secrets_only_with_safe_names_and_quoting() {
        let env = build(&[
            entry("OpenAI key (dev)", SECRET, "sk-fake$HOME#x"),
            entry("openai KEY dev", SECRET, "second"),
            entry("9 lives", SECRET, "it's\ntwo \"lines\""),
            entry("Bank", PASSWORD, "must-not-export"),
        ]);
        assert!(env.contains("\nOPENAI_KEY_DEV='sk-fake$HOME#x'\n"));
        assert!(env.contains("\nOPENAI_KEY_DEV_2='second'\n"));
        assert!(env.contains("\n_9_LIVES=\"it's\\ntwo \\\"lines\\\"\"\n"));
        assert!(!env.contains("must-not-export"));
    }

    #[test]
    fn variable_names() {
        assert_eq!(variable_name("Stripe — live key"), "STRIPE_LIVE_KEY");
        assert_eq!(variable_name("///"), "KEY");
    }
}
