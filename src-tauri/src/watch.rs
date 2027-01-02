//! Watches a copied secret until it is cleared from the clipboard or something else replaces it.
//! The clipboard is behind a trait so that the decisions can be tested without touching it.

use serde::Serialize;

pub trait Clipboard {
    /// Changes whenever the clipboard changes; 0 if Windows will not say.
    fn sequence(&mut self) -> u32;
    /// Whether the clipboard still holds the value with this fingerprint. An error if another program has it open.
    fn holds(&mut self, fingerprint: [u8; 32]) -> Result<bool, String>;
    /// Empties the clipboard if it holds that value, and says whether it did.
    fn clear_if(&mut self, fingerprint: [u8; 32]) -> Result<bool, String>;
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum End {
    Cleared,
    Replaced,
}

pub struct Watch {
    fingerprint: [u8; 32],
    /// On a clock that keeps running while the PC sleeps.
    deadline: u64,
    /// The sequence number at which the value was last seen.
    seen: u32,
}

impl Watch {
    pub fn new(fingerprint: [u8; 32], deadline: u64) -> Watch {
        Watch { fingerprint, deadline, seen: 0 }
    }

    /// Looks once. `None` means: look again, also when the clipboard was held by another program.
    pub fn tick(&mut self, clipboard: &mut impl Clipboard, now: u64) -> Option<End> {
        if now >= self.deadline {
            return match clipboard.clear_if(self.fingerprint) {
                Ok(true) => Some(End::Cleared),
                Ok(false) => Some(End::Replaced),
                Err(_) => None,
            };
        }
        let sequence = clipboard.sequence();
        if sequence != 0 && sequence == self.seen {
            return None;
        }
        // A changed number is not enough: only the content says whether the value is gone.
        match clipboard.holds(self.fingerprint) {
            Ok(true) => {
                self.seen = sequence;
                None
            }
            Ok(false) => Some(End::Replaced),
            Err(_) => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const OURS: [u8; 32] = [1; 32];

    #[derive(Default)]
    struct Fake {
        sequence: u32,
        content: Option<[u8; 32]>,
        held: bool,
        reads: u32,
    }

    impl Clipboard for Fake {
        fn sequence(&mut self) -> u32 {
            self.sequence
        }
        fn holds(&mut self, fingerprint: [u8; 32]) -> Result<bool, String> {
            if self.held {
                return Err("held".into());
            }
            self.reads += 1;
            Ok(self.content == Some(fingerprint))
        }
        fn clear_if(&mut self, fingerprint: [u8; 32]) -> Result<bool, String> {
            let ours = self.holds(fingerprint)?;
            if ours {
                self.content = None;
            }
            Ok(ours)
        }
    }

    fn copied() -> (Watch, Fake) {
        (Watch::new(OURS, 30_000), Fake { sequence: 7, content: Some(OURS), ..Fake::default() })
    }

    #[test]
    fn clears_our_value_at_the_deadline_and_not_before() {
        let (mut watch, mut clipboard) = copied();
        assert_eq!(watch.tick(&mut clipboard, 300), None);
        assert_eq!(watch.tick(&mut clipboard, 29_999), None);
        assert_eq!(clipboard.content, Some(OURS));
        assert_eq!(watch.tick(&mut clipboard, 30_000), Some(End::Cleared));
        assert_eq!(clipboard.content, None);
    }

    #[test]
    fn reads_the_clipboard_only_after_a_change() {
        let (mut watch, mut clipboard) = copied();
        for now in [300, 600, 900] {
            watch.tick(&mut clipboard, now);
        }
        assert_eq!(clipboard.reads, 1);
        // The number moves but the value is still there.
        clipboard.sequence = 8;
        assert_eq!(watch.tick(&mut clipboard, 1200), None);
        assert_eq!(clipboard.reads, 2);
    }

    #[test]
    fn ends_when_something_else_is_copied_and_leaves_it_alone() {
        let (mut watch, mut clipboard) = copied();
        watch.tick(&mut clipboard, 300);
        clipboard.sequence = 8;
        clipboard.content = Some([2; 32]);
        assert_eq!(watch.tick(&mut clipboard, 600), Some(End::Replaced));
        assert_eq!(clipboard.content, Some([2; 32]));

        let (mut watch, mut clipboard) = copied();
        clipboard.content = Some([2; 32]);
        assert_eq!(watch.tick(&mut clipboard, 30_000), Some(End::Replaced));
        assert_eq!(clipboard.content, Some([2; 32]));
    }

    #[test]
    fn retries_while_another_program_holds_the_clipboard() {
        let (mut watch, mut clipboard) = copied();
        clipboard.held = true;
        assert_eq!(watch.tick(&mut clipboard, 300), None);
        assert_eq!(watch.tick(&mut clipboard, 31_000), None);
        clipboard.held = false;
        assert_eq!(watch.tick(&mut clipboard, 31_300), Some(End::Cleared));
    }
}
