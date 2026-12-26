import "../styles/teammates.css";
import { Popover, type PopoverAnchor } from "../../../shared/ui/Popover";
import { Copy, CornerDownRight, Pin, PinOff, Sparkles, StickyNote } from "../../../shared/ui/icons";
import { copyText } from "../../../platform/tauri/clipboard";

export const QUICK_REACTIONS = ["👍", "👎", "❤️", "😂", "🎉"] as const;

export function MessageMenu({
  anchor,
  selectionText,
  messageText,
  onReact,
  onReply,
  onReadAloud,
  pinned,
  onTogglePin,
  onRemember,
  onRememberShared,
  onClose,
}: {
  readonly anchor: PopoverAnchor;
  readonly selectionText: string;
  readonly messageText: string;
  readonly onReact: (emoji: string) => void;
  readonly onReply: () => void;
  readonly onReadAloud?: ((text: string) => void) | undefined;
  readonly pinned?: boolean | undefined;
  readonly onTogglePin?: (() => void) | undefined;
  readonly onRemember?: ((text: string) => void) | undefined;
  readonly onRememberShared?: ((text: string) => void) | undefined;
  readonly onClose: () => void;
}) {
  if (!anchor) return null;
  const snippet = (selectionText || messageText).trim();
  return (
    <Popover anchor={anchor} onDismiss={onClose} width={224} autoFocus={false}>
      <div className="tm">
        <div className="tm-menu" role="menu" aria-label="Message actions">
          <div className="tm-menu__reactions" role="group" aria-label="React">
            {QUICK_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                className="tm-menu__emoji"
                aria-label={`React ${emoji}`}
                onClick={() => {
                  onReact(emoji);
                  onClose();
                }}
              >
                {emoji}
              </button>
            ))}
          </div>
          <div className="tm-menu__sep" />
          <button
            type="button"
            className="tm-menu__item"
            role="menuitem"
            onClick={() => {
              onReply();
              onClose();
            }}
          >
            <CornerDownRight className="size-3.5" /> Reply
          </button>
          <button
            type="button"
            className="tm-menu__item"
            role="menuitem"
            onClick={() => {
              void copyText(snippet).catch(() => {});
              onClose();
            }}
          >
            <Copy className="size-3.5" /> {selectionText.trim() ? "Copy selection" : "Copy"}
          </button>
          {onReadAloud && snippet ? (
            <button
              type="button"
              className="tm-menu__item"
              role="menuitem"
              onClick={() => {
                onReadAloud(snippet);
                onClose();
              }}
            >
              🔊 Read aloud
            </button>
          ) : null}
          {onTogglePin ? (
            <button
              type="button"
              className="tm-menu__item"
              role="menuitem"
              onClick={() => {
                onTogglePin();
                onClose();
              }}
            >
              {pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}{" "}
              {pinned ? "Unpin message" : "Pin message"}
            </button>
          ) : null}
          {onRemember && snippet ? (
            <>
              <div className="tm-menu__sep" />
              <button
                type="button"
                className="tm-menu__item"
                role="menuitem"
                onClick={() => {
                  onRemember(snippet);
                  onClose();
                }}
              >
                <StickyNote className="size-3.5" /> Remember this
              </button>
              {onRememberShared ? (
                <button
                  type="button"
                  className="tm-menu__item"
                  role="menuitem"
                  onClick={() => {
                    onRememberShared(snippet);
                    onClose();
                  }}
                >
                  <Sparkles className="size-3.5" /> Save to team brain
                </button>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </Popover>
  );
}
