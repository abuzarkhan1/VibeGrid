import { useEffect, useRef, useState, type CSSProperties } from "react";
import { readProjectImage } from "../../../platform/tauri/fs";
import { sniffDocumentImageMime } from "../../files/model/filePreview";

export type DocumentImageAttributes = {
  alt?: string;
  title?: string;
  width?: number | string;
  height?: number | string;
  align?: string;
};

function cssSize(value: number | string | undefined): string | undefined {
  if (value === undefined || value === "") return undefined;
  return /^\d+(?:\.\d+)?$/.test(String(value)) ? `${value}px` : String(value);
}

export function ImageAltText({ alt, title }: { alt?: string; title?: string }) {
  const text = alt?.trim();
  if (!text) return null;
  return (
    <span
      data-image-alt=""
      title={title}
      className="text-[0.92em] italic text-content-muted"
    >
      {text}
    </span>
  );
}

function releaseBlob(ref: { current: string | null }) {
  if (!ref.current) return;
  URL.revokeObjectURL(ref.current);
  ref.current = null;
}

export function DocumentImage({
  path,
  root,
  relative,
  alt,
  title,
  width,
  height,
  align,
}: DocumentImageAttributes & {
  path: string;
  root: string;
  relative: string;
}) {
  const boxRef = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const blobRef = useRef<string | null>(null);

  useEffect(() => {
    const box = boxRef.current;
    if (!box || near) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true);
      },
      { rootMargin: "400px" },
    );
    observer.observe(box);
    return () => observer.disconnect();
  }, [near]);

  useEffect(() => {
    if (!near) return;
    let cancelled = false;
    setUrl(null);
    setFailed(false);
    readProjectImage(root, relative).then(
      (bytes) => {
        if (cancelled) return;
        const mime = sniffDocumentImageMime(relative, bytes);
        if (!mime) {
          setFailed(true);
          return;
        }
        const created = URL.createObjectURL(
          new Blob([bytes], { type: mime }),
        );
        blobRef.current = created;
        setUrl(created);
      },
      () => {
        if (!cancelled) setFailed(true);
      },
    );
    return () => {
      cancelled = true;
      releaseBlob(blobRef);
    };
  }, [near, root, relative]);

  if (failed) return <ImageAltText alt={alt} title={title ?? relative} />;

  // EXTERNAL(Tailwind): Tailwind Preflight sets `img { display: block }`, which breaks inline
  // badge rows and `<p align="center">` centering unless `display: inline` is explicitly
  // restored.
  const style: CSSProperties = {
    display: "inline",
    maxWidth: "100%",
    width: cssSize(width),
    height: cssSize(height) ?? "auto",
  };
  if (!url) {
    return (
      <span
        ref={boxRef}
        data-document-image={path}
        role={alt ? "img" : undefined}
        aria-label={alt || undefined}
        style={{
          ...style,
          display: "inline-block",
          height: cssSize(height),
          verticalAlign: "middle",
        }}
      />
    );
  }
  return (
    <img
      src={url}
      alt={alt ?? ""}
      title={title}
      width={width}
      height={height}
      {...(align ? { align } : {})}
      data-document-image={path}
      draggable={false}
      style={style}
      onError={() => {
        releaseBlob(blobRef);
        setUrl(null);
        setFailed(true);
      }}
    />
  );
}
