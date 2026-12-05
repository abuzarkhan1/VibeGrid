//! Notifications for paired phones, sent through Expo's push service so they
//! arrive while the app is closed. The desktop sends them itself; there is no
//! server of ours in between.
use serde_json::{json, Value};
use std::io::Read;

const ENDPOINT: &str = "https://exp.host/--/api/v2/push/send";
/// Expo takes at most this many messages per request.
const MAX_BATCH: usize = 100;
const MAX_RESPONSE_BYTES: u64 = 1 << 20;
/// The phone's Android channel for session alerts.
const CHANNEL: &str = "sessions";

#[derive(Clone)]
pub struct Notice {
    pub title: String,
    /// Under the title on iOS, as the project a session is in.
    pub subtitle: Option<String>,
    pub body: String,
    /// What the phone opens when it is tapped.
    pub data: Value,
}

impl Notice {
    /// Remove session and project content before the push is sent through Expo.
    /// Keep only the routing data needed to open the corresponding screen.
    pub fn without_content(mut self) -> Self {
        self.title = "VibeGrid".into();
        self.subtitle = None;
        self.body = "Open VibeGrid to view the update.".into();
        if let Some(data) = self.data.as_object_mut() {
            data.retain(|key, value| {
                matches!(key.as_str(), "projectId" | "sessionId" | "monoId") && value.is_string()
            });
        } else {
            self.data = Value::Object(Default::default());
        }
        self
    }
}

/// One paired phone: where Expo delivers, and the public key its previews are
/// sealed to. A phone that registered before previews existed has no key and
/// keeps receiving the generic fallback.
#[derive(Clone, Debug, PartialEq)]
pub struct PushTarget {
    pub token: String,
    pub key: Option<String>,
}

/// Sends `notice` to each target. Returns the tokens Expo says no longer reach
/// a phone, to forget.
///
/// A `private` notice carries its readable title, subtitle and body only inside
/// the sealed envelope; the visible fields and data carry the routing target and
/// a generic prompt. The phone opens the envelope with its pairing identity.
pub fn send(targets: &[PushTarget], notice: &Notice, private: bool) -> Result<Vec<String>, String> {
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(std::time::Duration::from_secs(5))
        .timeout(std::time::Duration::from_secs(15))
        .build();
    let mut gone = Vec::new();
    for batch in targets.chunks(MAX_BATCH) {
        let messages: Vec<Value> = batch
            .iter()
            .map(|target| message(target, notice, private))
            .collect();
        let response = agent
            .post(ENDPOINT)
            .set("Accept", "application/json")
            .set("Content-Type", "application/json")
            .send_string(&Value::from(messages).to_string());
        let response = match response {
            Ok(response) | Err(ureq::Error::Status(_, response)) => response,
            Err(error) => return Err(format!("Could not reach Expo push: {error}")),
        };
        let status = response.status();
        let mut bytes = Vec::new();
        response
            .into_reader()
            .take(MAX_RESPONSE_BYTES)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        let value: Value = serde_json::from_slice(&bytes).unwrap_or_default();
        if status != 200 {
            return Err(format!("Expo push returned HTTP {status}: {value}"));
        }
        let tokens: Vec<String> = batch.iter().map(|target| target.token.clone()).collect();
        gone.extend(unregistered(&tokens, &value));
    }
    Ok(gone)
}

fn message(target: &PushTarget, notice: &Notice, private: bool) -> Value {
    let sealed = private
        .then_some(target.key.as_deref())
        .flatten()
        .and_then(|key| seal_preview(key, notice).ok());
    // Only a private notice is stripped; a user-visible alert keeps its text.
    let visible = if private {
        notice.clone().without_content()
    } else {
        notice.clone()
    };
    let mut data = visible.data.clone();
    if let Some(envelope) = sealed {
        if let Some(object) = data.as_object_mut() {
            object.insert("enc".into(), json!(envelope));
        }
    }
    let mut message = json!({
        "to": target.token,
        "title": visible.title,
        "body": visible.body,
        "data": data,
        "sound": "default",
        "priority": "high",
        "channelId": CHANNEL,
    });
    if let Some(subtitle) = &visible.subtitle {
        message["subtitle"] = json!(subtitle);
    }
    message
}

/// The readable part of a private notice, sealed to one phone's pairing key.
fn seal_preview(key: &str, notice: &Notice) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let key = STANDARD.decode(key).map_err(|_| "Invalid device key")?;
    let plaintext = json!({
        "title": notice.title,
        "subtitle": notice.subtitle,
        "body": notice.body,
    });
    vibegrid_mobile_link::seal_preview(&key, plaintext.to_string().as_bytes())
}

/// Expo answers each message in order with a ticket; `DeviceNotRegistered`
/// means the app is gone from that phone.
fn unregistered(tokens: &[String], response: &Value) -> Vec<String> {
    let Some(tickets) = response["data"].as_array() else {
        return Vec::new();
    };
    tokens
        .iter()
        .zip(tickets)
        .filter(|(_, ticket)| ticket["details"]["error"] == "DeviceNotRegistered")
        .map(|(token, _)| token.clone())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn messages_carry_the_tap_target_and_unregistered_phones_are_found_in_order() {
        let notice = Notice {
            title: "Fix the build".into(),
            subtitle: Some("vibegrid".into()),
            body: "Finished".into(),
            data: json!({"sessionId":"s"}),
        };
        let target = PushTarget {
            token: "ExponentPushToken[a]".into(),
            key: None,
        };
        let message = message(&target, &notice, false);
        assert_eq!(message["data"]["sessionId"], "s");
        assert_eq!(message["subtitle"], "vibegrid");
        let tokens = vec!["ExponentPushToken[a]".into(), "ExponentPushToken[b]".into()];
        let response = json!({"data":[
            {"status":"ok","id":"1"},
            {"status":"error","details":{"error":"DeviceNotRegistered"}},
        ]});
        assert_eq!(unregistered(&tokens, &response), ["ExponentPushToken[b]"]);
    }

    #[test]
    fn generic_notice_keeps_the_tap_target_but_never_contains_session_content() {
        let notice = Notice {
            title: "Secret project / private answer".into(),
            subtitle: Some("Secret project".into()),
            body: "Private answer".into(),
            data: json!({
                "projectId":"p",
                "sessionId":"s",
                "monoId":"m",
                "title":"Secret project",
                "preview":"Private answer"
            }),
        }
        .without_content();
        let target = PushTarget {
            token: "ExponentPushToken[a]".into(),
            key: None,
        };
        let message = message(&target, &notice, true);
        assert_eq!(message["title"], "VibeGrid");
        assert!(message.get("subtitle").is_none());
        assert_eq!(message["body"], "Open VibeGrid to view the update.");
        assert_eq!(message["data"]["projectId"], "p");
        assert_eq!(message["data"]["sessionId"], "s");
        assert_eq!(message["data"]["monoId"], "m");
        assert!(message["data"].get("title").is_none());
        assert!(message["data"].get("preview").is_none());
        let serialized = message.to_string();
        assert!(!serialized.contains("Secret project"));
        assert!(!serialized.contains("Private answer"));
    }

    #[test]
    fn a_keyed_phone_gets_the_preview_sealed_to_its_pairing_identity() {
        let phone = vibegrid_mobile_link::Identity::generate().unwrap();
        let key = vibegrid_mobile_link::device_public_key(&phone.certificate).unwrap();
        let notice = Notice {
            title: "Fix the build".into(),
            subtitle: Some("vibegrid".into()),
            body: "Finished".into(),
            data: json!({"sessionId":"s","projectId":"p"}),
        };
        let target = PushTarget {
            token: "ExponentPushToken[a]".into(),
            key: Some(key),
        };
        let message = message(&target, &notice, true);
        // The visible push stays generic; only the routing target is readable.
        assert_eq!(message["title"], "VibeGrid");
        assert_eq!(message["body"], "Open VibeGrid to view the update.");
        assert_eq!(message["data"]["sessionId"], "s");
        assert!(message["data"].get("title").is_none());
        let serialized = message.to_string();
        assert!(!serialized.contains("Fix the build"));
        assert!(!serialized.contains("Finished"));
        let envelope = message["data"]["enc"].as_str().unwrap();
        let opened = vibegrid_mobile_link::open_preview(&phone, envelope).unwrap();
        let preview: Value = serde_json::from_str(&opened).unwrap();
        assert_eq!(preview["title"], "Fix the build");
        assert_eq!(preview["subtitle"], "vibegrid");
        assert_eq!(preview["body"], "Finished");
    }

    #[test]
    fn a_keyed_phone_with_an_unreadable_key_gets_the_generic_fallback() {
        let notice = Notice {
            title: "Fix the build".into(),
            subtitle: None,
            body: "Finished".into(),
            data: json!({"sessionId":"s"}),
        };
        let target = PushTarget {
            token: "ExponentPushToken[a]".into(),
            key: Some("not a key".into()),
        };
        let message = message(&target, &notice, true);
        assert_eq!(message["title"], "VibeGrid");
        assert!(message["data"].get("enc").is_none());
        assert!(!message.to_string().contains("Fix the build"));
    }
}
