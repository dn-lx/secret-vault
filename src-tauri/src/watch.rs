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

/// What one look at the clipboard leads to.
#[derive(Debug, PartialEq)]
pub enum Tick {
    /// Look again.
    Wait,
    /// Something else is there before the deadline: tell the page, and keep watching, because
    /// a program that only borrowed the clipboard may put the value back.
    Borrowed,
    /// Done, with the event still to send, if any.
    Over(Option<End>),
}

pub struct Watch {
    fingerprint: [u8; 32],
    /// On a clock that keeps running while the PC sleeps.
    deadline: u64,
    /// The sequence number at which the value was last seen.
    seen: u32,
    /// The page has been told that the value was replaced; no more reads until the deadline.
    replaced: bool,
}

impl Watch {
    pub fn new(fingerprint: [u8; 32], deadline: u64) -> Watch {
        Watch { fingerprint, deadline, seen: 0, replaced: false }
    }

    /// Looks once. An error from the clipboard, such as another program holding it, means: try again.
    pub fn tick(&mut self, clipboard: &mut impl Clipboard, now: u64) -> Tick {
        if now >= self.deadline {
            return match clipboard.clear_if(self.fingerprint) {
                Ok(true) => Tick::Over(Some(End::Cleared)),
                Ok(false) => Tick::Over((!self.replaced).then_some(End::Replaced)),
                Err(_) => Tick::Wait,
            };
        }
        if self.replaced {
            return Tick::Wait;
        }
        let sequence = clipboard.sequence();
        if sequence != 0 && sequence == self.seen {
            return Tick::Wait;
        }
        // A changed number is not enough: only the content says whether the value is gone.
        match clipboard.holds(self.fingerprint) {
            Ok(true) => {
                self.seen = sequence;
                Tick::Wait
            }
            Ok(false) => {
                self.replaced = true;
                Tick::Borrowed
            }
            Err(_) => Tick::Wait,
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
        assert_eq!(watch.tick(&mut clipboard, 300), Tick::Wait);
        assert_eq!(watch.tick(&mut clipboard, 29_999), Tick::Wait);
        assert_eq!(clipboard.content, Some(OURS));
        assert_eq!(watch.tick(&mut clipboard, 30_000), Tick::Over(Some(End::Cleared)));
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
        assert_eq!(watch.tick(&mut clipboard, 1200), Tick::Wait);
        assert_eq!(clipboard.reads, 2);
    }

    #[test]
    fn clears_a_value_that_was_borrowed_and_put_back() {
        let (mut watch, mut clipboard) = copied();
        watch.tick(&mut clipboard, 300);
        clipboard.sequence = 8;
        clipboard.content = Some([2; 32]);
        assert_eq!(watch.tick(&mut clipboard, 600), Tick::Borrowed);
        let reads = clipboard.reads;
        clipboard.sequence = 9;
        clipboard.content = Some(OURS);
        assert_eq!(watch.tick(&mut clipboard, 900), Tick::Wait);
        assert_eq!(clipboard.reads, reads);
        assert_eq!(watch.tick(&mut clipboard, 30_000), Tick::Over(Some(End::Cleared)));
        assert_eq!(clipboard.content, None);
    }

    #[test]
    fn leaves_other_content_alone_and_says_replaced_once() {
        let (mut watch, mut clipboard) = copied();
        clipboard.content = Some([2; 32]);
        assert_eq!(watch.tick(&mut clipboard, 600), Tick::Borrowed);
        assert_eq!(watch.tick(&mut clipboard, 900), Tick::Wait);
        assert_eq!(watch.tick(&mut clipboard, 30_000), Tick::Over(None));
        assert_eq!(clipboard.content, Some([2; 32]));

        // First noticed at the deadline: that is the one event.
        let (mut watch, mut clipboard) = copied();
        clipboard.content = Some([2; 32]);
        assert_eq!(watch.tick(&mut clipboard, 30_000), Tick::Over(Some(End::Replaced)));
        assert_eq!(clipboard.content, Some([2; 32]));
    }

    #[test]
    fn retries_while_another_program_holds_the_clipboard() {
        let (mut watch, mut clipboard) = copied();
        clipboard.held = true;
        assert_eq!(watch.tick(&mut clipboard, 300), Tick::Wait);
        assert_eq!(watch.tick(&mut clipboard, 31_000), Tick::Wait);
        clipboard.held = false;
        assert_eq!(watch.tick(&mut clipboard, 31_300), Tick::Over(Some(End::Cleared)));
    }
}
