import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type UIEvent,
} from "react";
import "../styles/teammates.css";
import { ArrowDownCircle } from "../../../shared/ui/icons";
import { useReducedMotion } from "../kit/useReducedMotion";
import { CrewScrollRail, type CrewScrollRailAnchor } from "./CrewScrollRail";

const offsets = new Map<string,number>();
const TAIL_SLACK = 48;

export function Transcript({
  sessionKey,
  revisionKey,
  hasMore = false,
  onLoadOlder,
  unreadSinceBottom,
  railAnchors,
  onRailJump,
  topOverlay,activeWork,
  children,
}: {
  readonly sessionKey: string;
  readonly revisionKey: string | number;
  readonly hasMore?: boolean | undefined;
  readonly onLoadOlder?: (() => void) | undefined;
  readonly unreadSinceBottom?: number | undefined;
  readonly railAnchors?: readonly CrewScrollRailAnchor[] | undefined;
  readonly onRailJump?: ((id: string) => void) | undefined;
  readonly activeWork?:string[];
  readonly topOverlay?: ReactNode | undefined;
  readonly children: ReactNode;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const atBottomRef = useRef(true);
  const anchorRef = useRef<{ height: number; top: number } | null>(null);
  const loadingOlderRef = useRef(false);
  const glideFrameRef = useRef<number | null>(null);
  const [away, setAway] = useState(false);
  const [workAway,setWorkAway]=useState<boolean|null>(null);
  const workKey=JSON.stringify(activeWork??[]);
  useLayoutEffect(()=>{
    const el=scrollRef.current;
    if(!el||!activeWork?.length){setWorkAway(null);return;}
    const check=()=>{
      const bounds=el.getBoundingClientRect();
      const visible=new Set(Array.from(el.querySelectorAll<HTMLElement>("[data-task-card],[data-delegation]")).filter(n=>{
        const r=n.getBoundingClientRect();
        return r.height>0 && r.bottom>bounds.top && r.top<bounds.bottom;
      }).map(n=>n.dataset.taskCard??n.dataset.delegation));
      setWorkAway(activeWork.some(id=>!visible.has(id)));
    };
    check();
    el.addEventListener("scroll",check,{passive:true});
    const ro=typeof ResizeObserver==="undefined"?null:new ResizeObserver(check);
    ro?.observe(el);if(el.firstElementChild)ro?.observe(el.firstElementChild);
    return ()=>{ro?.disconnect();el.removeEventListener("scroll",check);};
  },[sessionKey,revisionKey,workKey]);
  const reduced = useReducedMotion();

  const syncPaneAttributes = useCallback((el: HTMLDivElement) => {
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = distance <= TAIL_SLACK;
    if (atBottomRef.current !== atBottom) {
      atBottomRef.current = atBottom;
      setAway(!atBottom);
    }
    const pane = el.closest(".tm-thread-pane");
    if (pane) {
      if (el.scrollTop > 4) pane.setAttribute("data-under-top", "true");
      else pane.removeAttribute("data-under-top");
      if (!atBottom && distance > 4) pane.setAttribute("data-under-bottom", "true");
      else pane.removeAttribute("data-under-bottom");
    }
  }, []);

  const handleScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    const el = event.currentTarget;
    syncPaneAttributes(el);
    offsets.delete(sessionKey);
    if(!atBottomRef.current)offsets.set(sessionKey,el.scrollTop);
    if(offsets.size>100)offsets.delete(offsets.keys().next().value!);
    if (
      el.scrollTop < 64 &&
      hasMore &&
      onLoadOlder &&
      !loadingOlderRef.current &&
      !anchorRef.current
    ) {
      loadingOlderRef.current = true;
      anchorRef.current = { height: el.scrollHeight, top: el.scrollTop };
      onLoadOlder();
    }
  }, [hasMore, onLoadOlder, syncPaneAttributes, sessionKey]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (anchorRef.current) {
      const delta = el.scrollHeight - anchorRef.current.height;
      el.scrollTop = anchorRef.current.top + delta;
      anchorRef.current = null;
      loadingOlderRef.current = false;
      syncPaneAttributes(el);
      return;
    }
    if (atBottomRef.current) {
      el.scrollTop = el.scrollHeight;
      syncPaneAttributes(el);
    }
  }, [revisionKey, syncPaneAttributes]);

  useLayoutEffect(() => {
    const saved = offsets.get(sessionKey);
    loadingOlderRef.current = false;
    anchorRef.current = null;
    atBottomRef.current = saved===undefined;
    setAway(saved!==undefined);
    const id = requestAnimationFrame(() => {
      const el = scrollRef.current;
      if (!el) return;
      el.scrollTop = saved ?? el.scrollHeight;
      syncPaneAttributes(el);
    });
    return () => cancelAnimationFrame(id);
  }, [sessionKey, syncPaneAttributes]);

  useEffect(() => {
    return () => {
      if (glideFrameRef.current !== null) cancelAnimationFrame(glideFrameRef.current);
    };
  }, []);

  const glideToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (reduced) {
      el.scrollTop = el.scrollHeight;
      syncPaneAttributes(el);
      return;
    }
    if (glideFrameRef.current !== null) cancelAnimationFrame(glideFrameRef.current);
    const startTop = el.scrollTop;
    const start = performance.now();
    const duration = 320;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - (1 - t) ** 3;
      el.scrollTop = startTop + (el.scrollHeight - el.clientHeight - startTop) * eased;
      if (t < 1) {
        glideFrameRef.current = requestAnimationFrame(step);
      } else {
        glideFrameRef.current = null;
        atBottomRef.current = true;
        setAway(false);
        syncPaneAttributes(el);
      }
    };
    glideFrameRef.current = requestAnimationFrame(step);
  }, [reduced, syncPaneAttributes]);

  return (
    <div className="tm-transcript-wrap">
      {(workAway??away) ? topOverlay : null}
      <div className="tm-thread" ref={scrollRef} onScroll={handleScroll} role="log" aria-live="off">
        <div className="tm-thread__inner">{children}</div>
      </div>
      {railAnchors && railAnchors.length >= 2 && onRailJump ? (
        <CrewScrollRail
          anchors={railAnchors}
          scrollContainerRef={scrollRef}
          onJump={onRailJump}
        />
      ) : null}
      {away ? (
        <button type="button" className="tm-jump-bottom" onClick={glideToBottom} aria-label="Jump to latest messages">
          <ArrowDownCircle className="size-3.5" />
          {unreadSinceBottom && unreadSinceBottom > 0 ? `${unreadSinceBottom} new` : "Latest"}
        </button>
      ) : null}
    </div>
  );
}
