import { useEffect, useRef, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Code2,
  Eraser,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  Image as ImageIcon,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  Minus,
  Palette,
  Quote,
  Redo2,
  Strikethrough,
  Underline,
  Undo2,
} from "lucide-react";

export type RichTextComposerProps = {
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
  minHeight?: number;
  ariaLabel?: string;
};

/**
 * A dependency-free rich-text composer built on the browser editing API. It
 * exposes the formatting an administrator expects from a mail client — headings,
 * emphasis, lists, quotes, alignment, links, images, colour, highlight and a raw
 * HTML source view — while keeping the produced value a plain HTML string that
 * the server stores and sends unchanged.
 */
export function RichTextComposer({ value, onChange, placeholder = "Compose your message…", minHeight = 260, ariaLabel = "Message body" }: RichTextComposerProps) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const [sourceMode, setSourceMode] = useState(false);
  const [sourceDraft, setSourceDraft] = useState(value);
  const [textColor, setTextColor] = useState("#e9f0f7");
  const [highlightColor, setHighlightColor] = useState("#f5c56b");

  useEffect(() => {
    if (sourceMode) return;
    const element = editorRef.current;
    if (element && element.innerHTML !== value) element.innerHTML = value || "";
  }, [value, sourceMode]);

  const sync = () => onChange(editorRef.current?.innerHTML || "");

  const exec = (command: string, argument?: string) => {
    if (sourceMode) return;
    editorRef.current?.focus();
    document.execCommand(command, false, argument);
    sync();
  };

  const createLink = () => {
    const url = window.prompt("Link URL (https://…)");
    if (url && /^https?:\/\//i.test(url.trim())) exec("createLink", url.trim());
  };

  const insertImage = () => {
    const url = window.prompt("Image URL (https://…)");
    if (url && /^https:\/\//i.test(url.trim())) exec("insertImage", url.trim());
  };

  const toggleSource = () => {
    if (!sourceMode) {
      setSourceDraft(value);
      setSourceMode(true);
    } else {
      onChange(sourceDraft);
      setSourceMode(false);
    }
  };

  const button = (label: string, icon: React.ReactNode, onRun: () => void) => (
    <button type="button" className="rich-text-button" title={label} aria-label={label} onMouseDown={(event) => event.preventDefault()} onClick={onRun}>
      {icon}
    </button>
  );

  return (
    <div className="rich-text-composer">
      <div className="rich-text-toolbar" role="toolbar" aria-label="Message formatting">
        <div className="rich-text-group">
          {button("Undo", <Undo2 size={15} />, () => exec("undo"))}
          {button("Redo", <Redo2 size={15} />, () => exec("redo"))}
        </div>
        <div className="rich-text-group">
          <select className="rich-text-select" aria-label="Paragraph style" defaultValue="" onMouseDown={(event) => event.stopPropagation()} onChange={(event) => { exec("formatBlock", event.target.value || "p"); event.target.value = ""; }}>
            <option value="">Paragraph style</option>
            <option value="p">Paragraph</option>
            <option value="h1">Heading 1</option>
            <option value="h2">Heading 2</option>
            <option value="h3">Heading 3</option>
            <option value="blockquote">Quote</option>
            <option value="pre">Code block</option>
          </select>
        </div>
        <div className="rich-text-group">
          {button("Bold", <Bold size={15} />, () => exec("bold"))}
          {button("Italic", <Italic size={15} />, () => exec("italic"))}
          {button("Underline", <Underline size={15} />, () => exec("underline"))}
          {button("Strikethrough", <Strikethrough size={15} />, () => exec("strikeThrough"))}
        </div>
        <div className="rich-text-group">
          {button("Heading 1", <Heading1 size={15} />, () => exec("formatBlock", "h1"))}
          {button("Heading 2", <Heading2 size={15} />, () => exec("formatBlock", "h2"))}
          {button("Heading 3", <Heading3 size={15} />, () => exec("formatBlock", "h3"))}
        </div>
        <div className="rich-text-group">
          {button("Bulleted list", <List size={15} />, () => exec("insertUnorderedList"))}
          {button("Numbered list", <ListOrdered size={15} />, () => exec("insertOrderedList"))}
          {button("Quote", <Quote size={15} />, () => exec("formatBlock", "blockquote"))}
        </div>
        <div className="rich-text-group">
          {button("Align left", <AlignLeft size={15} />, () => exec("justifyLeft"))}
          {button("Align centre", <AlignCenter size={15} />, () => exec("justifyCenter"))}
          {button("Align right", <AlignRight size={15} />, () => exec("justifyRight"))}
        </div>
        <div className="rich-text-group">
          {button("Insert link", <LinkIcon size={15} />, createLink)}
          {button("Insert image", <ImageIcon size={15} />, insertImage)}
          {button("Horizontal rule", <Minus size={15} />, () => exec("insertHorizontalRule"))}
        </div>
        <div className="rich-text-group rich-text-colors">
          <label title="Text colour" className="rich-text-color">
            <Palette size={14} />
            <input type="color" aria-label="Text colour" value={textColor} onChange={(event) => { setTextColor(event.target.value); exec("foreColor", event.target.value); }} />
          </label>
          <label title="Highlight colour" className="rich-text-color">
            <Highlighter size={14} />
            <input type="color" aria-label="Highlight colour" value={highlightColor} onChange={(event) => { setHighlightColor(event.target.value); exec("hiliteColor", event.target.value); }} />
          </label>
        </div>
        <div className="rich-text-group">
          {button("Clear formatting", <Eraser size={15} />, () => exec("removeFormat"))}
          <button type="button" className={`rich-text-button${sourceMode ? " active" : ""}`} title="Edit HTML source" aria-label="Edit HTML source" aria-pressed={sourceMode} onClick={toggleSource}>
            <Code2 size={15} />
          </button>
        </div>
      </div>
      {sourceMode ? (
        <textarea className="rich-text-source" aria-label="HTML source" value={sourceDraft} onChange={(event) => { setSourceDraft(event.target.value); onChange(event.target.value); }} spellCheck={false} />
      ) : (
        <div
          ref={editorRef}
          className="rich-text-editor"
          style={{ minHeight }}
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label={ariaLabel}
          data-placeholder={placeholder}
          onInput={sync}
          onBlur={sync}
        />
      )}
    </div>
  );
}
