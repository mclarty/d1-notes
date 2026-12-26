import { Crepe } from "@milkdown/crepe";
import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/frame.css";
import { isSafeEditorHref, parseAttachmentHref } from "../../src/shared/attachments";

export interface NoteEditorHandlers {
  onChange: (markdown: string) => void;
  onUploadFile: (file: File) => Promise<{ id: string; markdown: string }>;
  resolveImageUrl: (url: string) => Promise<string> | string;
  onOpenAttachment: (id: string) => Promise<void> | void;
  onOpenHref: (href: string) => void;
  onOpenImageSrc?: (src: string) => boolean;
}

interface MountedEditor {
  crepe: Crepe;
  host: HTMLElement;
  loadedMarkdown: string;
  ready: boolean;
}

let mounted: MountedEditor | null = null;
let mountChain: Promise<void> = Promise.resolve();

function enqueue(task: () => Promise<void>): Promise<void> {
  const next = mountChain.then(task, task);
  mountChain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

function currentMarkdown(): string {
  if (!mounted?.ready) return mounted?.loadedMarkdown ?? "";
  return mounted.crepe.getMarkdown();
}

async function destroyMounted(): Promise<void> {
  const current = mounted;
  mounted = null;
  if (!current) return;
  current.ready = false;
  await current.crepe.destroy();
}

function closestAnchor(target: EventTarget | null): HTMLAnchorElement | null {
  if (!(target instanceof Element)) return null;
  return target.closest("a");
}

function handleEditorClick(handlers: NoteEditorHandlers, event: MouseEvent): void {
  if (event.target instanceof HTMLImageElement && handlers.onOpenImageSrc?.(event.target.src)) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  const anchor = closestAnchor(event.target);
  if (!anchor) return;
  const href = anchor.getAttribute("href") || "";
  if (!isSafeEditorHref(href)) {
    event.preventDefault();
    return;
  }
  const attachment = parseAttachmentHref(href);
  const modified = event.metaKey || event.ctrlKey || event.button === 1;
  if (event.shiftKey && !modified) return;
  if (attachment && (modified || event.detail === 1)) {
    event.preventDefault();
    event.stopPropagation();
    void handlers.onOpenAttachment(attachment.id);
    return;
  }
  if (modified) {
    event.preventDefault();
    handlers.onOpenHref(href);
  }
}

async function insertUploadedMarkdown(markdown: string): Promise<void> {
  if (!mounted?.ready) return;
  const current = mounted.crepe.getMarkdown().replace(/\s+$/, "");
  const next = current ? `${current}\n\n${markdown}\n` : `${markdown}\n`;
  mounted.crepe.setMarkdown(next);
  handlersOnChange(next);
}

let handlersOnChange: (markdown: string) => void = () => undefined;

async function uploadAndInsert(handlers: NoteEditorHandlers, files: File[]): Promise<void> {
  for (const file of files) {
    const uploaded = await handlers.onUploadFile(file);
    await insertUploadedMarkdown(uploaded.markdown);
  }
}

export function getNoteEditorMarkdown(): string | null {
  if (!mounted) return null;
  return currentMarkdown();
}

export function noteEditorIsFocused(): boolean {
  const active = document.activeElement;
  if (!active || !mounted) return false;
  return mounted.host.contains(active);
}

export function setNoteEditorMarkdown(markdown: string): void {
  if (!mounted) return;
  mounted.loadedMarkdown = markdown;
  if (!mounted.ready) return;
  if (mounted.crepe.getMarkdown() === markdown) return;
  mounted.crepe.setMarkdown(markdown, { origin: "host" });
}

export async function destroyNoteEditor(): Promise<void> {
  await enqueue(() => destroyMounted());
}

export async function mountNoteEditor(host: HTMLElement, markdown: string, handlers: NoteEditorHandlers): Promise<void> {
  await enqueue(async () => {
    await destroyMounted();
    handlersOnChange = handlers.onChange;
    host.replaceChildren();
    const crepe = new Crepe({
      root: host,
      defaultValue: markdown,
      preserveSource: true,
      ariaLabel: "Note body",
      features: {
        [Crepe.Feature.Latex]: false,
        [Crepe.Feature.TopBar]: false,
      },
      featureConfigs: {
        [Crepe.Feature.Placeholder]: {
          text: "Write GitHub Flavored Markdown…",
        },
        [Crepe.Feature.ImageBlock]: {
          proxyDomURL: (url) => handlers.resolveImageUrl(url),
          onUpload: async (file) => {
            const uploaded = await handlers.onUploadFile(file);
            return `/api/attachments/${uploaded.id}`;
          },
        },
        [Crepe.Feature.ListItem]: {
          orderedListMarkers: ["decimal"],
        },
      },
    });

    crepe.on((listener) => {
      listener.markdownUpdated((_ctx, next, _prev, info) => {
        if (!mounted?.ready) return;
        if (info.origins.length > 0 && info.origins.every((origin) => origin === "host")) return;
        handlers.onChange(next);
      });
    });

    const onClick = (event: MouseEvent) => handleEditorClick(handlers, event);
    const onAuxClick = (event: MouseEvent) => {
      if (event.button === 1) handleEditorClick(handlers, event);
    };
    const onDrop = (event: DragEvent) => {
      const files = [...(event.dataTransfer?.files ?? [])];
      const others = files.filter((file) => !file.type.startsWith("image/"));
      if (!others.length) return;
      event.preventDefault();
      event.stopPropagation();
      void uploadAndInsert(handlers, files);
    };
    const onPaste = (event: ClipboardEvent) => {
      const files = [...(event.clipboardData?.files ?? [])];
      const others = files.filter((file) => !file.type.startsWith("image/"));
      if (!others.length) return;
      event.preventDefault();
      void uploadAndInsert(handlers, others);
    };

    host.addEventListener("click", onClick);
    host.addEventListener("auxclick", onAuxClick);
    host.addEventListener("drop", onDrop, true);
    host.addEventListener("paste", onPaste, true);

    mounted = { crepe, host, loadedMarkdown: markdown, ready: false };
    await crepe.create();
    if (mounted?.crepe !== crepe) {
      await crepe.destroy();
      return;
    }
    mounted.ready = true;
  });
}
