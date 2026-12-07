//! Account policy is independent of WebView2 and the desktop UI.
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Side {
    Left,
    Right,
}
impl Side {
    pub fn other(self) -> Self {
        match self {
            Self::Left => Self::Right,
            Self::Right => Self::Left,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Service {
    Whatsapp,
    Telegram,
    Discord,
    X,
    Instagram,
    Threads,
    Messenger,
    Facebook,
    Wechat,
    Slack,
    Linkedin,
}
impl Service {
    pub fn url(self) -> &'static str {
        match self {
            Self::Whatsapp => "https://web.whatsapp.com/",
            Self::Telegram => "https://web.telegram.org/a/",
            Self::Discord => "https://discord.com/app",
            Self::X => "https://x.com/",
            Self::Instagram => "https://www.instagram.com/",
            Self::Threads => "https://www.threads.com/",
            Self::Messenger => "https://www.facebook.com/messages/",
            Self::Facebook => "https://www.facebook.com/",
            Self::Wechat => "https://web.wechat.com/",
            Self::Slack => "https://app.slack.com/client/",
            Self::Linkedin => "https://www.linkedin.com/feed/",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: Uuid,
    pub service: Service,
    pub name: String,
    pub keep_active: bool,
    pub last_side: Option<Side>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Slots {
    pub left: Uuid,
    pub right: Uuid,
}
impl Slots {
    pub fn get(&self, side: Side) -> Uuid {
        match side {
            Side::Left => self.left,
            Side::Right => self.right,
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Settings {
    pub schema: u32,
    pub accounts: Vec<Account>,
    pub slots: Slots,
}
impl Default for Settings {
    fn default() -> Self {
        let left = Uuid::new_v4();
        let right = Uuid::new_v4();
        Self {
            schema: 1,
            accounts: vec![
                Account {
                    id: left,
                    service: Service::Whatsapp,
                    name: "WhatsApp".into(),
                    keep_active: false,
                    last_side: Some(Side::Left),
                },
                Account {
                    id: right,
                    service: Service::Telegram,
                    name: "Telegram".into(),
                    keep_active: false,
                    last_side: Some(Side::Right),
                },
            ],
            slots: Slots { left, right },
        }
    }
}
impl Settings {
    pub fn validate(&self) -> Result<(), String> {
        if self.schema != 1 {
            return Err("Unsupported settings schema".into());
        }
        if !(2..=30).contains(&self.accounts.len()) {
            return Err("Expected 2–30 accounts".into());
        }
        let mut ids = HashSet::new();
        for a in &self.accounts {
            if !ids.insert(a.id) || a.name.trim().is_empty() || a.name.chars().count() > 40 {
                return Err("Invalid or duplicate account".into());
            }
        }
        if self.slots.left == self.slots.right
            || !ids.contains(&self.slots.left)
            || !ids.contains(&self.slots.right)
        {
            return Err("Invalid panel assignment".into());
        }
        Ok(())
    }
    pub fn side(&self, id: Uuid) -> Option<Side> {
        if self.slots.left == id {
            Some(Side::Left)
        } else if self.slots.right == id {
            Some(Side::Right)
        } else {
            None
        }
    }
    pub fn live_accounts(&self) -> impl Iterator<Item = &Account> {
        self.accounts
            .iter()
            .filter(|a| self.side(a.id).is_some() || a.keep_active)
    }
    pub fn select(&mut self, side: Side, id: Uuid) -> Result<(), String> {
        if !self.accounts.iter().any(|a| a.id == id) {
            return Err("Unknown account".into());
        }
        self.remember_sides();
        let previous = self.slots.get(side);
        if self.slots.get(side.other()) == id {
            match side {
                Side::Left => self.slots.right = previous,
                Side::Right => self.slots.left = previous,
            }
        }
        match side {
            Side::Left => self.slots.left = id,
            Side::Right => self.slots.right = id,
        }
        self.remember_sides();
        Ok(())
    }
    fn remember_sides(&mut self) {
        let slots = self.slots.clone();
        for a in &mut self.accounts {
            if a.id == slots.left {
                a.last_side = Some(Side::Left);
            } else if a.id == slots.right {
                a.last_side = Some(Side::Right);
            }
        }
    }
    pub fn add(&mut self, service: Service, name: String) -> Result<Uuid, String> {
        let name = name.trim().to_owned();
        if self.accounts.len() >= 30 || name.is_empty() || name.chars().count() > 40 {
            return Err("Use a name of 1–40 characters; maximum 30 accounts".into());
        }
        let id = Uuid::new_v4();
        self.accounts.push(Account {
            id,
            service,
            name,
            keep_active: false,
            last_side: None,
        });
        Ok(id)
    }
    pub fn set_keep_active(&mut self, id: Uuid, enabled: bool) -> Result<(), String> {
        let a = self
            .accounts
            .iter_mut()
            .find(|a| a.id == id)
            .ok_or("Unknown account")?;
        a.keep_active = enabled;
        Ok(())
    }
    pub fn activation_side(&self, id: Uuid) -> Option<Side> {
        self.accounts
            .iter()
            .find(|a| a.id == id)
            .map(|a| self.side(id).or(a.last_side).unwrap_or(Side::Right))
    }
}

/// Notification requests cannot bypass a locked app. Only the newest pending request survives.
#[derive(Default)]
pub struct Activation {
    pending: Option<Uuid>,
}
impl Activation {
    pub fn request(
        &mut self,
        settings: &mut Settings,
        id: Uuid,
        locked: bool,
    ) -> Result<(), String> {
        if settings.activation_side(id).is_none() {
            return Err("Unknown account".into());
        }
        self.pending = Some(id);
        self.resume(settings, locked)
    }
    pub fn resume(&mut self, settings: &mut Settings, locked: bool) -> Result<(), String> {
        if locked {
            return Ok(());
        }
        if let Some(id) = self.pending.take() {
            if let Some(side) = settings.activation_side(id) {
                settings.select(side, id)?;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn switching_swaps_panels_without_duplicate_views() {
        let mut s = Settings::default();
        let old = s.slots.clone();
        s.select(Side::Left, old.right).unwrap();
        assert_eq!(s.slots.right, old.left);
        assert_eq!(s.slots.left, old.right);
        s.validate().unwrap();
    }
    #[test]
    fn master_config_alone_controls_background_lifetime() {
        let mut s = Settings::default();
        let old = s.slots.left;
        let third = s.add(Service::Whatsapp, "Work".into()).unwrap();
        s.select(Side::Left, third).unwrap();
        assert!(!s.live_accounts().any(|a| a.id == old));
        s.set_keep_active(old, true).unwrap();
        assert!(s.live_accounts().any(|a| a.id == old));
        s.set_keep_active(old, false).unwrap();
        assert_eq!(s.live_accounts().count(), 2);
    }
    #[test]
    fn notification_waits_for_unlock_and_restores_last_side() {
        let mut s = Settings::default();
        let old = s.slots.left;
        let third = s.add(Service::Telegram, "Work".into()).unwrap();
        s.select(Side::Left, third).unwrap();
        let mut a = Activation::default();
        a.request(&mut s, old, true).unwrap();
        assert_eq!(s.slots.left, third);
        a.resume(&mut s, false).unwrap();
        assert_eq!(s.slots.left, old);
    }
    #[test]
    fn invalid_settings_and_unknown_selection_are_rejected() {
        let mut s = Settings::default();
        let before = s.slots.left;
        assert!(s.select(Side::Left, Uuid::new_v4()).is_err());
        assert_eq!(s.slots.left, before);
        s.accounts.push(s.accounts[0].clone());
        assert!(s.validate().is_err());
        assert!(serde_json::from_str::<Account>(r#"{"id":"../../profile"}"#).is_err());
    }
    #[test]
    fn settings_roundtrip_preserves_account_identity_and_policy() {
        let mut s = Settings::default();
        s.accounts[0].keep_active = true;
        let json = serde_json::to_string(&s).unwrap();
        let restored: Settings = serde_json::from_str(&json).unwrap();
        restored.validate().unwrap();
        assert_eq!(restored.slots.left, s.slots.left);
        assert!(restored.accounts[0].keep_active);
    }
}
