#!/usr/bin/env python3
"""Lightweight Markdown reader with DOCX and PDF export."""

from __future__ import annotations

from dataclasses import dataclass, field
from html import escape as xml_escape
from pathlib import Path
import re
import subprocess
import sys
import textwrap
import zipfile

try:
    import tkinter as tk
    from tkinter import filedialog, font as tkfont, messagebox, ttk
except ImportError:
    tk = None
    filedialog = None
    tkfont = None
    messagebox = None
    ttk = None

try:
    from PySide6 import QtCore, QtGui, QtWidgets
except ImportError:
    QtCore = None
    QtGui = None
    QtWidgets = None


@dataclass
class Inline:
    text: str
    style: str = "normal"
    href: str = ""


@dataclass
class Block:
    kind: str
    text: str = ""
    level: int = 0
    items: list[dict[str, object]] = field(default_factory=list)
    rows: list[list[str]] = field(default_factory=list)


LIST_RE = re.compile(r"^(\s*)([-*+]|\d+[.)])\s+(.*)$")
HEADING_RE = re.compile(r"^(#{1,6})\s+(.*?)\s*#*\s*$")
FENCE_RE = re.compile(r"^\s*(```+|~~~+)")
HR_RE = re.compile(r"^\s{0,3}([-*_])(?:\s*\1){2,}\s*$")


def parse_markdown(markdown: str) -> list[Block]:
    """Parse enough Markdown for a compact reader/exporter."""
    lines = markdown.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    blocks: list[Block] = []
    i = 0

    while i < len(lines):
        line = lines[i]

        if not line.strip():
            i += 1
            continue

        fence = FENCE_RE.match(line)
        if fence:
            marker = fence.group(1)
            code_lines: list[str] = []
            i += 1
            while i < len(lines) and not lines[i].lstrip().startswith(marker[:3]):
                code_lines.append(lines[i])
                i += 1
            if i < len(lines):
                i += 1
            blocks.append(Block(kind="code", text="\n".join(code_lines)))
            continue

        heading = HEADING_RE.match(line)
        if heading:
            blocks.append(
                Block(kind="heading", level=len(heading.group(1)), text=heading.group(2).strip())
            )
            i += 1
            continue

        if i + 1 < len(lines) and is_setext_heading(lines[i + 1]):
            level = 1 if lines[i + 1].strip().startswith("=") else 2
            blocks.append(Block(kind="heading", level=level, text=line.strip()))
            i += 2
            continue

        if HR_RE.match(line):
            blocks.append(Block(kind="hr"))
            i += 1
            continue

        if is_table_start(lines, i):
            rows = [split_table_row(lines[i])]
            i += 2
            while i < len(lines) and looks_like_table_row(lines[i]):
                rows.append(split_table_row(lines[i]))
                i += 1
            blocks.append(Block(kind="table", rows=normalize_table_rows(rows)))
            continue

        if line.lstrip().startswith(">"):
            quote_lines: list[str] = []
            while i < len(lines) and (lines[i].lstrip().startswith(">") or not lines[i].strip()):
                if lines[i].lstrip().startswith(">"):
                    quote_lines.append(re.sub(r"^\s*>\s?", "", lines[i]))
                else:
                    quote_lines.append("")
                i += 1
            blocks.append(Block(kind="quote", text="\n".join(quote_lines).strip()))
            continue

        list_match = LIST_RE.match(line)
        if list_match:
            items: list[dict[str, object]] = []
            while i < len(lines):
                current = LIST_RE.match(lines[i])
                if not current:
                    break
                marker = current.group(2)
                ordered = marker[0].isdigit()
                depth = len(current.group(1).replace("\t", "    ")) // 2
                number = int(re.match(r"\d+", marker).group(0)) if ordered else None
                text = current.group(3).strip()
                i += 1
                continuation: list[str] = []
                while i < len(lines) and lines[i].strip() and not LIST_RE.match(lines[i]):
                    if lines[i].startswith((" ", "\t")):
                        continuation.append(lines[i].strip())
                        i += 1
                    else:
                        break
                if continuation:
                    text = " ".join([text] + continuation)
                items.append({"text": text, "ordered": ordered, "number": number, "depth": depth})
            blocks.append(Block(kind="list", items=items))
            continue

        paragraph_lines = [line.strip()]
        i += 1
        while i < len(lines) and lines[i].strip() and not starts_new_block(lines, i):
            paragraph_lines.append(lines[i].strip())
            i += 1
        blocks.append(Block(kind="paragraph", text=" ".join(paragraph_lines)))

    return blocks


def starts_new_block(lines: list[str], index: int) -> bool:
    line = lines[index]
    return bool(
        HEADING_RE.match(line)
        or FENCE_RE.match(line)
        or HR_RE.match(line)
        or LIST_RE.match(line)
        or line.lstrip().startswith(">")
        or is_table_start(lines, index)
        or (index + 1 < len(lines) and is_setext_heading(lines[index + 1]))
    )


def is_setext_heading(line: str) -> bool:
    stripped = line.strip()
    return bool(stripped) and set(stripped) in ({"="}, {"-"}) and len(stripped) >= 2


def split_table_row(line: str) -> list[str]:
    stripped = line.strip()
    if stripped.startswith("|"):
        stripped = stripped[1:]
    if stripped.endswith("|"):
        stripped = stripped[:-1]
    return [cell.strip() for cell in stripped.split("|")]


def looks_like_table_row(line: str) -> bool:
    return "|" in line and bool(line.strip())


def is_table_separator(line: str) -> bool:
    if not looks_like_table_row(line):
        return False
    cells = split_table_row(line)
    return bool(cells) and all(re.fullmatch(r":?-{3,}:?", cell.replace(" ", "")) for cell in cells)


def is_table_start(lines: list[str], index: int) -> bool:
    return (
        index + 1 < len(lines)
        and looks_like_table_row(lines[index])
        and is_table_separator(lines[index + 1])
    )


def normalize_table_rows(rows: list[list[str]]) -> list[list[str]]:
    if not rows:
        return rows
    width = max(len(row) for row in rows)
    return [row + [""] * (width - len(row)) for row in rows]


def parse_inlines(text: str) -> list[Inline]:
    inlines: list[Inline] = []
    buffer: list[str] = []
    i = 0

    def flush() -> None:
        if buffer:
            inlines.append(Inline("".join(buffer)))
            buffer.clear()

    while i < len(text):
        if text[i] == "\\" and i + 1 < len(text):
            buffer.append(text[i + 1])
            i += 2
            continue

        if text[i] == "`":
            end = text.find("`", i + 1)
            if end != -1:
                flush()
                inlines.append(Inline(text[i + 1 : end], "code"))
                i = end + 1
                continue

        if text.startswith("![", i):
            link = parse_link_like(text, i, image=True)
            if link:
                alt, target, end = link
                flush()
                label = f"[Image: {alt or target}]"
                if target:
                    label = f"{label} ({target})"
                inlines.append(Inline(label, "italic"))
                i = end
                continue

        if text.startswith("[", i):
            link = parse_link_like(text, i, image=False)
            if link:
                label, target, end = link
                flush()
                inlines.append(Inline(label, "link", target))
                i = end
                continue

        for marker, style in (
            ("***", "bold_italic"),
            ("___", "bold_italic"),
            ("**", "bold"),
            ("__", "bold"),
            ("~~", "strike"),
            ("*", "italic"),
            ("_", "italic"),
        ):
            if text.startswith(marker, i) and valid_emphasis_start(text, i, marker):
                end = find_emphasis_end(text, marker, i + len(marker))
                if end != -1:
                    flush()
                    inlines.append(Inline(text[i + len(marker) : end], style))
                    i = end + len(marker)
                    break
        else:
            buffer.append(text[i])
            i += 1
            continue
        continue

    flush()
    return inlines


def parse_link_like(text: str, index: int, image: bool) -> tuple[str, str, int] | None:
    start = index + 2 if image else index + 1
    close_label = text.find("]", start)
    if close_label == -1 or close_label + 1 >= len(text) or text[close_label + 1] != "(":
        return None
    close_target = text.find(")", close_label + 2)
    if close_target == -1:
        return None
    return text[start:close_label], text[close_label + 2 : close_target], close_target + 1


def valid_emphasis_start(text: str, index: int, marker: str) -> bool:
    if marker == "_" and index > 0 and text[index - 1].isalnum():
        return False
    after = index + len(marker)
    return after < len(text) and not text[after].isspace()


def find_emphasis_end(text: str, marker: str, start: int) -> int:
    position = start
    while True:
        position = text.find(marker, position)
        if position == -1:
            return -1
        if marker != "_" or position + len(marker) >= len(text) or not text[position + len(marker)].isalnum():
            return position
        position += len(marker)


def plain_text(text: str) -> str:
    parts: list[str] = []
    for inline in parse_inlines(text):
        parts.append(inline.text)
        if inline.style == "link" and inline.href and inline.href != inline.text:
            parts.append(f" ({inline.href})")
    return "".join(parts)


def inline_to_html(inline: Inline) -> str:
    text = xml_escape(inline.text)
    if inline.style == "bold":
        return f"<strong>{text}</strong>"
    if inline.style == "italic":
        return f"<em>{text}</em>"
    if inline.style == "bold_italic":
        return f"<strong><em>{text}</em></strong>"
    if inline.style == "strike":
        return f"<s>{text}</s>"
    if inline.style == "code":
        return f"<code>{text}</code>"
    if inline.style == "link":
        href = xml_escape(inline.href)
        return f'<a href="{href}">{text}</a>' if href else text
    return text


def inlines_to_html(text: str) -> str:
    return "".join(inline_to_html(inline) for inline in parse_inlines(text))


def blocks_to_html(blocks: list[Block], title: str = "") -> str:
    body: list[str] = []
    for block in blocks:
        if block.kind == "heading":
            level = min(max(block.level, 1), 6)
            body.append(f"<h{level}>{inlines_to_html(block.text)}</h{level}>")
        elif block.kind == "paragraph":
            body.append(f"<p>{inlines_to_html(block.text)}</p>")
        elif block.kind == "quote":
            lines = [inlines_to_html(line) for line in block.text.splitlines()]
            body.append(f"<blockquote>{'<br>'.join(lines)}</blockquote>")
        elif block.kind == "list":
            body.append('<div class="list">')
            for item in block.items:
                depth = int(item["depth"])
                ordered = bool(item["ordered"])
                marker = f"{item['number']}." if ordered else "&bull;"
                margin = depth * 22
                body.append(
                    f'<div class="list-item" style="margin-left:{margin}px">'
                    f'<span class="marker">{marker}</span>'
                    f'<span>{inlines_to_html(str(item["text"]))}</span>'
                    "</div>"
                )
            body.append("</div>")
        elif block.kind == "code":
            body.append(f"<pre><code>{xml_escape(block.text)}</code></pre>")
        elif block.kind == "table":
            table_rows = []
            for row_index, row in enumerate(block.rows):
                tag = "th" if row_index == 0 else "td"
                cells = "".join(f"<{tag}>{inlines_to_html(cell)}</{tag}>" for cell in row)
                table_rows.append(f"<tr>{cells}</tr>")
            body.append(f"<table>{''.join(table_rows)}</table>")
        elif block.kind == "hr":
            body.append("<hr>")

    safe_title = xml_escape(title)
    title_html = f"<title>{safe_title}</title>" if safe_title else ""
    return (
        "<!doctype html>"
        "<html><head>"
        '<meta charset="utf-8">'
        f"{title_html}"
        "<style>"
        "body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;"
        "font-size:15px;line-height:1.55;color:#1f2328;background:#fbfbfb;"
        "margin:22px 28px;}"
        "h1,h2,h3,h4,h5,h6{line-height:1.25;margin:1.1em 0 .45em;font-weight:700;}"
        "h1{font-size:30px;border-bottom:1px solid #d0d7de;padding-bottom:8px;}"
        "h2{font-size:24px;border-bottom:1px solid #d8dee4;padding-bottom:6px;}"
        "h3{font-size:20px;}h4{font-size:17px;}h5{font-size:15px;}h6{font-size:14px;color:#57606a;}"
        "p{margin:.75em 0;}a{color:#0969da;text-decoration:none;}"
        "code{font-family:Menlo,Consolas,'Courier New',monospace;background:#eff1f3;"
        "border-radius:4px;padding:2px 4px;font-size:.92em;}"
        "pre{background:#f3f4f6;border:1px solid #d8dee4;border-radius:6px;"
        "padding:12px;white-space:pre-wrap;}"
        "pre code{background:transparent;padding:0;}"
        "blockquote{border-left:4px solid #d0d7de;margin:1em 0;padding:.2em 1em;color:#57606a;background:#f6f8fa;}"
        ".list{margin:.75em 0;}.list-item{display:flex;gap:8px;margin:.25em 0;}"
        ".marker{min-width:24px;color:#57606a;text-align:right;}"
        "table{border-collapse:collapse;margin:1em 0;width:100%;}"
        "th,td{border:1px solid #d0d7de;padding:6px 8px;text-align:left;vertical-align:top;}"
        "th{background:#f6f8fa;font-weight:700;}hr{border:0;border-top:1px solid #d0d7de;margin:1.4em 0;}"
        "</style></head><body>"
        f"{''.join(body)}"
        "</body></html>"
    )


def empty_state_html() -> str:
    return (
        "<!doctype html>"
        "<html><head>"
        '<meta charset="utf-8">'
        "<title>Markdown Reader</title>"
        "<style>"
        "body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;"
        "background:#fbfbfb;color:#1f2328;margin:0;}"
        ".wrap{max-width:760px;margin:72px auto;padding:0 32px;}"
        ".panel{border:1px solid #d0d7de;border-radius:8px;background:#ffffff;padding:28px 32px;}"
        "h1{font-size:28px;line-height:1.25;margin:0 0 8px;font-weight:700;}"
        ".state{font-size:15px;color:#57606a;margin:0 0 24px;}"
        ".grid{display:grid;grid-template-columns:150px 1fr;gap:10px 18px;font-size:14px;}"
        ".label{color:#57606a;font-weight:600;}"
        ".value{color:#24292f;}"
        ".hint{margin-top:24px;padding-top:18px;border-top:1px solid #d8dee4;"
        "font-size:14px;color:#57606a;}"
        "</style></head><body>"
        '<main class="wrap">'
        '<section class="panel">'
        "<h1>Markdown Reader</h1>"
        '<p class="state">No document selected</p>'
        '<div class="grid">'
        '<div class="label">Input</div><div class="value">Markdown document</div>'
        '<div class="label">Preview</div><div class="value">Headings, lists, tables, links, quotes, and code blocks</div>'
        '<div class="label">Export</div><div class="value">DOCX or PDF</div>'
        "</div>"
        '<div class="hint">Choose a file using the Open control, the in-window File menu, or the macOS menu bar.</div>'
        "</section>"
        "</main>"
        "</body></html>"
    )


def format_table(rows: list[list[str]]) -> str:
    if not rows:
        return ""
    widths = [max(len(row[index]) for row in rows) for index in range(len(rows[0]))]
    formatted: list[str] = []
    for row_index, row in enumerate(rows):
        line = " | ".join(cell.ljust(widths[index]) for index, cell in enumerate(row))
        formatted.append(line)
        if row_index == 0:
            formatted.append("-+-".join("-" * width for width in widths))
    return "\n".join(formatted)


class MarkdownReaderApp:
    def __init__(self, root: tk.Tk) -> None:
        self.root = root
        self.root.title("Markdown Reader")
        self.root.geometry("900x650")
        self.current_path: Path | None = None
        self.blocks: list[Block] = []

        self._build_fonts()
        self._build_menu()
        self._build_layout()
        self._configure_tags()
        self._show_empty_state()

    def _build_fonts(self) -> None:
        family = "Helvetica"
        self.fonts = {
            "body": tkfont.Font(family=family, size=12),
            "bold": tkfont.Font(family=family, size=12, weight="bold"),
            "italic": tkfont.Font(family=family, size=12, slant="italic"),
            "bold_italic": tkfont.Font(family=family, size=12, weight="bold", slant="italic"),
            "h1": tkfont.Font(family=family, size=24, weight="bold"),
            "h2": tkfont.Font(family=family, size=20, weight="bold"),
            "h3": tkfont.Font(family=family, size=17, weight="bold"),
            "h4": tkfont.Font(family=family, size=15, weight="bold"),
            "h5": tkfont.Font(family=family, size=13, weight="bold"),
            "h6": tkfont.Font(family=family, size=12, weight="bold"),
            "code": tkfont.Font(family="Menlo", size=11),
        }

    def _build_menu(self) -> None:
        menu_bar = tk.Menu(self.root)
        file_menu = tk.Menu(menu_bar, tearoff=False)
        file_menu.add_command(label="Open...", accelerator="Cmd/Ctrl+O", command=self.open_file)
        file_menu.add_separator()
        file_menu.add_command(label="Export as DOCX...", command=self.export_docx)
        file_menu.add_command(label="Export as PDF...", command=self.export_pdf)
        file_menu.add_separator()
        file_menu.add_command(label="Exit", command=self.root.destroy)
        menu_bar.add_cascade(label="File", menu=file_menu)
        self.root.config(menu=menu_bar)

        self.root.bind_all("<Control-o>", lambda _event: self.open_file())
        self.root.bind_all("<Command-o>", lambda _event: self.open_file())

    def _build_layout(self) -> None:
        frame = ttk.Frame(self.root)
        frame.pack(fill="both", expand=True)

        self.text = tk.Text(
            frame,
            wrap="word",
            padx=18,
            pady=14,
            relief="flat",
            borderwidth=0,
            bg="#fbfbfb",
            fg="#1f2328",
            insertwidth=0,
            font=self.fonts["body"],
        )
        scrollbar = ttk.Scrollbar(frame, orient="vertical", command=self.text.yview)
        self.text.configure(yscrollcommand=scrollbar.set)

        self.text.grid(row=0, column=0, sticky="nsew")
        scrollbar.grid(row=0, column=1, sticky="ns")
        frame.columnconfigure(0, weight=1)
        frame.rowconfigure(0, weight=1)

        self.status = ttk.Label(self.root, text="Ready", anchor="w", padding=(8, 4))
        self.status.pack(side="bottom", fill="x")

    def _configure_tags(self) -> None:
        self.text.tag_configure("body", font=self.fonts["body"], spacing3=4)
        for level in range(1, 7):
            self.text.tag_configure(
                f"h{level}",
                font=self.fonts[f"h{level}"],
                spacing1=10,
                spacing3=8,
            )
        self.text.tag_configure("bold", font=self.fonts["bold"])
        self.text.tag_configure("italic", font=self.fonts["italic"])
        self.text.tag_configure("bold_italic", font=self.fonts["bold_italic"])
        self.text.tag_configure("strike", overstrike=True)
        self.text.tag_configure("link", foreground="#0969da", underline=True)
        self.text.tag_configure(
            "code",
            font=self.fonts["code"],
            background="#eff1f3",
            foreground="#24292f",
        )
        self.text.tag_configure(
            "code_block",
            font=self.fonts["code"],
            background="#f3f4f6",
            lmargin1=18,
            lmargin2=18,
            rmargin=18,
            spacing1=6,
            spacing3=8,
        )
        self.text.tag_configure(
            "quote",
            foreground="#57606a",
            background="#f6f8fa",
            lmargin1=22,
            lmargin2=22,
            rmargin=16,
            spacing1=6,
            spacing3=6,
        )
        self.text.tag_configure("table", font=self.fonts["code"], background="#f6f8fa")
        self.text.tag_configure("hr", foreground="#8c959f", spacing1=8, spacing3=8)

    def _show_empty_state(self) -> None:
        self.text.configure(state="normal")
        self.text.delete("1.0", "end")
        self.text.insert("end", "Markdown Reader\n", ("h1",))
        self.text.insert("end", "\nNo document selected\n\n", ("body",))
        self.text.insert(
            "end",
            "Choose a Markdown document using the Open control or the File menu.\n",
            ("body",),
        )
        self.text.configure(state="disabled")

    def open_file(self) -> None:
        file_name = filedialog.askopenfilename(
            title="Open Markdown File",
            filetypes=[
                ("Markdown files", "*.md *.markdown *.mdown *.mkd"),
                ("Text files", "*.txt"),
                ("All files", "*.*"),
            ],
        )
        if not file_name:
            return

        path = Path(file_name)
        try:
            content = read_text_file(path)
        except OSError as exc:
            messagebox.showerror("Open failed", f"Could not open file:\n{exc}")
            return

        self.current_path = path
        self.blocks = parse_markdown(content)
        self.render_blocks()
        self.status.configure(text=str(path))
        self.root.title(f"Markdown Reader - {path.name}")

    def render_blocks(self) -> None:
        self.text.configure(state="normal")
        self.text.delete("1.0", "end")

        for block in self.blocks:
            if block.kind == "heading":
                self.text.insert("end", plain_text(block.text) + "\n", (f"h{block.level}",))
                self.text.insert("end", "\n")
            elif block.kind == "paragraph":
                self._insert_inlines(parse_inlines(block.text), ("body",))
                self.text.insert("end", "\n\n")
            elif block.kind == "quote":
                for line in block.text.splitlines() or [""]:
                    self._insert_inlines(parse_inlines(line), ("quote",))
                    self.text.insert("end", "\n", ("quote",))
                self.text.insert("end", "\n")
            elif block.kind == "list":
                counters: dict[int, int] = {}
                for item in block.items:
                    depth = int(item["depth"])
                    ordered = bool(item["ordered"])
                    if ordered:
                        counters[depth] = int(item["number"] or counters.get(depth, 0) + 1)
                        marker = f"{counters[depth]}. "
                        counters[depth] += 1
                    else:
                        marker = "\u2022 "
                    indent = "  " * depth
                    self.text.insert("end", indent + marker, ("body",))
                    self._insert_inlines(parse_inlines(str(item["text"])), ("body",))
                    self.text.insert("end", "\n")
                self.text.insert("end", "\n")
            elif block.kind == "code":
                text = block.text if block.text.endswith("\n") else block.text + "\n"
                self.text.insert("end", text, ("code_block",))
                self.text.insert("end", "\n")
            elif block.kind == "table":
                self.text.insert("end", format_table(block.rows) + "\n\n", ("table",))
            elif block.kind == "hr":
                self.text.insert("end", "-" * 60 + "\n\n", ("hr",))

        self.text.configure(state="disabled")

    def _insert_inlines(self, inlines: list[Inline], base_tags: tuple[str, ...]) -> None:
        for inline in inlines:
            tags = base_tags if inline.style == "normal" else base_tags + (inline.style,)
            self.text.insert("end", inline.text, tags)
            if inline.style == "link" and inline.href and inline.href != inline.text:
                self.text.insert("end", f" ({inline.href})", base_tags)

    def export_docx(self) -> None:
        if not self.blocks:
            messagebox.showinfo("Nothing to export", "Open a Markdown file first.")
            return
        path = self._ask_export_path(".docx", [("Word document", "*.docx")])
        if not path:
            return
        try:
            write_docx(path, self.blocks, self.export_title)
        except OSError as exc:
            messagebox.showerror("Export failed", f"Could not export DOCX:\n{exc}")
            return
        self.status.configure(text=f"Exported DOCX: {path}")

    def export_pdf(self) -> None:
        if not self.blocks:
            messagebox.showinfo("Nothing to export", "Open a Markdown file first.")
            return
        path = self._ask_export_path(".pdf", [("PDF document", "*.pdf")])
        if not path:
            return
        try:
            write_pdf(path, self.blocks, self.export_title)
        except OSError as exc:
            messagebox.showerror("Export failed", f"Could not export PDF:\n{exc}")
            return
        self.status.configure(text=f"Exported PDF: {path}")

    def _ask_export_path(self, extension: str, filetypes: list[tuple[str, str]]) -> Path | None:
        stem = self.current_path.stem if self.current_path else "markdown_export"
        file_name = filedialog.asksaveasfilename(
            title="Export",
            initialfile=f"{stem}{extension}",
            defaultextension=extension,
            filetypes=filetypes + [("All files", "*.*")],
        )
        return Path(file_name) if file_name else None

    @property
    def export_title(self) -> str:
        return self.current_path.stem if self.current_path else "Markdown export"


def read_text_file(path: Path) -> str:
    for encoding in ("utf-8", "utf-8-sig", "cp1252"):
        try:
            return path.read_text(encoding=encoding)
        except UnicodeDecodeError:
            continue
    return path.read_text(encoding="utf-8", errors="replace")


def write_docx(path: Path, blocks: list[Block], title: str) -> None:
    document_xml = build_document_xml(blocks)
    styles_xml = build_styles_xml()

    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as docx:
        docx.writestr("[Content_Types].xml", content_types_xml())
        docx.writestr("_rels/.rels", package_relationships_xml())
        docx.writestr("word/_rels/document.xml.rels", document_relationships_xml())
        docx.writestr("word/document.xml", document_xml)
        docx.writestr("word/styles.xml", styles_xml)
        docx.writestr("docProps/core.xml", core_props_xml(title))
        docx.writestr("docProps/app.xml", app_props_xml())


def build_document_xml(blocks: list[Block]) -> str:
    body_parts: list[str] = []
    for block in blocks:
        if block.kind == "heading":
            style = f"Heading{min(max(block.level, 1), 6)}"
            body_parts.append(paragraph_xml(parse_inlines(block.text), style))
        elif block.kind == "paragraph":
            body_parts.append(paragraph_xml(parse_inlines(block.text)))
        elif block.kind == "quote":
            for line in block.text.splitlines() or [""]:
                body_parts.append(paragraph_xml(parse_inlines(line), "Quote"))
        elif block.kind == "list":
            for item in block.items:
                depth = int(item["depth"])
                ordered = bool(item["ordered"])
                if ordered:
                    prefix = f"{item['number']}. "
                else:
                    prefix = "\u2022 "
                text = ("  " * depth) + prefix + str(item["text"])
                body_parts.append(paragraph_xml(parse_inlines(text)))
        elif block.kind == "code":
            for line in block.text.splitlines() or [""]:
                body_parts.append(paragraph_xml([Inline(line, "code")], "CodeBlock"))
        elif block.kind == "table":
            body_parts.append(table_xml(block.rows))
        elif block.kind == "hr":
            body_parts.append(paragraph_xml([Inline("-" * 48)], "HorizontalRule"))

    section = (
        "<w:sectPr>"
        '<w:pgSz w:w="12240" w:h="15840"/>'
        '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" '
        'w:header="720" w:footer="720" w:gutter="0"/>'
        "</w:sectPr>"
    )
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body>{''.join(body_parts)}{section}</w:body>"
        "</w:document>"
    )


def paragraph_xml(inlines: list[Inline], style: str | None = None) -> str:
    ppr = f'<w:pPr><w:pStyle w:val="{style}"/></w:pPr>' if style else ""
    runs = "".join(run_xml(inline) for inline in inlines)
    return f"<w:p>{ppr}{runs}</w:p>"


def run_xml(inline: Inline) -> str:
    props: list[str] = []
    if inline.style in ("bold", "bold_italic"):
        props.append("<w:b/>")
    if inline.style in ("italic", "bold_italic"):
        props.append("<w:i/>")
    if inline.style == "strike":
        props.append("<w:strike/>")
    if inline.style == "link":
        props.append('<w:color w:val="0969DA"/><w:u w:val="single"/>')
    if inline.style == "code":
        props.append(
            '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New"/>'
            '<w:shd w:val="clear" w:fill="EFF1F3"/>'
        )
    rpr = f"<w:rPr>{''.join(props)}</w:rPr>" if props else ""
    text = xml_escape(inline.text)
    run = f'<w:r>{rpr}<w:t xml:space="preserve">{text}</w:t></w:r>'
    if inline.style == "link" and inline.href and inline.href != inline.text:
        href = xml_escape(f" ({inline.href})")
        run += f'<w:r><w:t xml:space="preserve">{href}</w:t></w:r>'
    return run


def table_xml(rows: list[list[str]]) -> str:
    border = '<w:top w:val="single" w:sz="4" w:space="0" w:color="D0D7DE"/>'
    borders = (
        "<w:tblBorders>"
        f"{border}"
        f'{border.replace("top", "left")}'
        f'{border.replace("top", "bottom")}'
        f'{border.replace("top", "right")}'
        f'{border.replace("top", "insideH")}'
        f'{border.replace("top", "insideV")}'
        "</w:tblBorders>"
    )
    table_parts = [f"<w:tbl><w:tblPr>{borders}</w:tblPr>"]
    for row in rows:
        table_parts.append("<w:tr>")
        for cell in row:
            table_parts.append(f"<w:tc>{paragraph_xml(parse_inlines(cell))}</w:tc>")
        table_parts.append("</w:tr>")
    table_parts.append("</w:tbl>")
    return "".join(table_parts)


def build_styles_xml() -> str:
    heading_styles = []
    for level, size in ((1, 32), (2, 28), (3, 24), (4, 22), (5, 20), (6, 18)):
        heading_styles.append(
            f'<w:style w:type="paragraph" w:styleId="Heading{level}">'
            f'<w:name w:val="heading {level}"/>'
            '<w:basedOn w:val="Normal"/>'
            '<w:next w:val="Normal"/>'
            f'<w:pPr><w:spacing w:before="240" w:after="120"/></w:pPr>'
            f'<w:rPr><w:b/><w:sz w:val="{size}"/><w:szCs w:val="{size}"/></w:rPr>'
            "</w:style>"
        )

    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        '<w:style w:type="paragraph" w:default="1" w:styleId="Normal">'
        '<w:name w:val="Normal"/>'
        '<w:rPr><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr>'
        "</w:style>"
        f"{''.join(heading_styles)}"
        '<w:style w:type="paragraph" w:styleId="Quote">'
        '<w:name w:val="Quote"/>'
        '<w:basedOn w:val="Normal"/>'
        '<w:pPr><w:ind w:left="360"/><w:spacing w:before="120" w:after="120"/></w:pPr>'
        '<w:rPr><w:i/><w:color w:val="57606A"/></w:rPr>'
        "</w:style>"
        '<w:style w:type="paragraph" w:styleId="CodeBlock">'
        '<w:name w:val="Code Block"/>'
        '<w:basedOn w:val="Normal"/>'
        '<w:pPr><w:spacing w:before="80" w:after="80"/></w:pPr>'
        '<w:rPr><w:rFonts w:ascii="Courier New" w:hAnsi="Courier New"/><w:sz w:val="20"/>'
        '<w:szCs w:val="20"/><w:shd w:val="clear" w:fill="F3F4F6"/></w:rPr>'
        "</w:style>"
        '<w:style w:type="paragraph" w:styleId="HorizontalRule">'
        '<w:name w:val="Horizontal Rule"/>'
        '<w:basedOn w:val="Normal"/>'
        '<w:rPr><w:color w:val="8C959F"/></w:rPr>'
        "</w:style>"
        "</w:styles>"
    )


def content_types_xml() -> str:
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/word/document.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        '<Override PartName="/word/styles.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
        '<Override PartName="/docProps/core.xml" '
        'ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
        '<Override PartName="/docProps/app.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'
        "</Types>"
    )


def package_relationships_xml() -> str:
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
        'Target="word/document.xml"/>'
        '<Relationship Id="rId2" '
        'Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" '
        'Target="docProps/core.xml"/>'
        '<Relationship Id="rId3" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" '
        'Target="docProps/app.xml"/>'
        "</Relationships>"
    )


def document_relationships_xml() -> str:
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" '
        'Target="styles.xml"/>'
        "</Relationships>"
    )


def core_props_xml(title: str) -> str:
    safe_title = xml_escape(title)
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<cp:coreProperties '
        'xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
        'xmlns:dc="http://purl.org/dc/elements/1.1/" '
        'xmlns:dcterms="http://purl.org/dc/terms/" '
        'xmlns:dcmitype="http://purl.org/dc/dcmitype/" '
        'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
        f"<dc:title>{safe_title}</dc:title>"
        "<dc:creator>Markdown Reader</dc:creator>"
        "</cp:coreProperties>"
    )


def app_props_xml() -> str:
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" '
        'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">'
        "<Application>Markdown Reader</Application>"
        "</Properties>"
    )


class SimplePdf:
    page_width = 612
    page_height = 792
    margin = 54

    def __init__(self) -> None:
        self.pages: list[list[str]] = []
        self.current: list[str] = []
        self.y = self.page_height - self.margin
        self.new_page()

    def new_page(self) -> None:
        self.current = []
        self.pages.append(self.current)
        self.y = self.page_height - self.margin

    def add_text(
        self,
        text: str,
        font: str = "F1",
        size: int = 11,
        indent: int = 0,
        leading: int | None = None,
    ) -> None:
        leading = leading or int(size * 1.4)
        usable_width = self.page_width - (self.margin * 2) - indent
        max_chars = max(12, int(usable_width / (size * (0.58 if font != "F4" else 0.62))))
        for line in text.splitlines() or [""]:
            wrapped = textwrap.wrap(line, width=max_chars, replace_whitespace=False) or [""]
            for wrapped_line in wrapped:
                self._ensure_space(leading)
                self.current.append(
                    f"BT /{font} {size} Tf {self.margin + indent} {self.y} Td "
                    f"({pdf_escape(wrapped_line)}) Tj ET"
                )
                self.y -= leading

    def add_rule(self) -> None:
        self._ensure_space(22)
        y = self.y - 4
        self.current.append(
            f"q 0.55 0.58 0.62 RG 0.8 w {self.margin} {y} m "
            f"{self.page_width - self.margin} {y} l S Q"
        )
        self.y -= 22

    def add_space(self, points: int) -> None:
        self._ensure_space(points)
        self.y -= points

    def _ensure_space(self, points: int) -> None:
        if self.y - points < self.margin:
            self.new_page()

    def write(self, path: Path) -> None:
        write_pdf_objects(path, ["\n".join(page) for page in self.pages])


def write_pdf(path: Path, blocks: list[Block], title: str) -> None:
    pdf = SimplePdf()
    if title:
        pdf.add_text(title, "F2", 18, leading=24)
        pdf.add_rule()

    counters: dict[int, int] = {}
    for block in blocks:
        if block.kind == "heading":
            sizes = {1: 22, 2: 18, 3: 15, 4: 13, 5: 12, 6: 11}
            size = sizes.get(block.level, 12)
            pdf.add_space(6)
            pdf.add_text(plain_text(block.text), "F2", size, leading=int(size * 1.35))
            pdf.add_space(4)
        elif block.kind == "paragraph":
            pdf.add_text(plain_text(block.text), "F1", 11)
            pdf.add_space(8)
        elif block.kind == "quote":
            for line in block.text.splitlines() or [""]:
                pdf.add_text(line, "F3", 11, indent=18)
            pdf.add_space(8)
        elif block.kind == "list":
            for item in block.items:
                depth = int(item["depth"])
                ordered = bool(item["ordered"])
                if ordered:
                    counters[depth] = int(item["number"] or counters.get(depth, 1))
                    marker = f"{counters[depth]}. "
                    counters[depth] += 1
                else:
                    marker = "- "
                pdf.add_text(marker + plain_text(str(item["text"])), "F1", 11, indent=depth * 18)
            pdf.add_space(8)
        elif block.kind == "code":
            for line in block.text.splitlines() or [""]:
                pdf.add_text(line, "F4", 9, indent=12, leading=12)
            pdf.add_space(8)
        elif block.kind == "table":
            for line in format_table(block.rows).splitlines():
                pdf.add_text(line, "F4", 9, leading=12)
            pdf.add_space(8)
        elif block.kind == "hr":
            pdf.add_rule()

    pdf.write(path)


def pdf_escape(text: str) -> str:
    safe = text.encode("latin-1", errors="replace").decode("latin-1")
    return safe.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def write_pdf_objects(path: Path, page_streams: list[str]) -> None:
    objects: list[bytes] = []

    def add_object(data: str | bytes) -> int:
        if isinstance(data, str):
            data = data.encode("latin-1")
        objects.append(data)
        return len(objects)

    catalog_id = add_object("<< /Type /Catalog /Pages 2 0 R >>")
    pages_id = add_object(b"")
    font_normal = add_object("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    font_bold = add_object("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>")
    font_italic = add_object("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique >>")
    font_code = add_object("<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>")
    font_resource = (
        f"/Font << /F1 {font_normal} 0 R /F2 {font_bold} 0 R "
        f"/F3 {font_italic} 0 R /F4 {font_code} 0 R >>"
    )

    page_ids: list[int] = []
    for stream in page_streams:
        stream_bytes = stream.encode("latin-1", errors="replace")
        content_id = add_object(
            b"<< /Length " + str(len(stream_bytes)).encode("ascii") + b" >>\nstream\n"
            + stream_bytes
            + b"\nendstream"
        )
        page_id = add_object(
            f"<< /Type /Page /Parent {pages_id} 0 R /MediaBox [0 0 612 792] "
            f"/Resources << {font_resource} >> /Contents {content_id} 0 R >>"
        )
        page_ids.append(page_id)

    kids = " ".join(f"{page_id} 0 R" for page_id in page_ids)
    objects[pages_id - 1] = f"<< /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >>".encode(
        "ascii"
    )

    output = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = [0]
    for index, data in enumerate(objects, start=1):
        offsets.append(len(output))
        output.extend(f"{index} 0 obj\n".encode("ascii"))
        output.extend(data)
        output.extend(b"\nendobj\n")

    xref_offset = len(output)
    output.extend(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    output.extend(b"0000000000 65535 f \n")
    for offset in offsets[1:]:
        output.extend(f"{offset:010d} 00000 n \n".encode("ascii"))
    output.extend(
        f"trailer\n<< /Size {len(objects) + 1} /Root {catalog_id} 0 R >>\n"
        f"startxref\n{xref_offset}\n%%EOF\n".encode("ascii")
    )
    path.write_bytes(output)


def run_qt_app() -> int:
    app = QtWidgets.QApplication(sys.argv)
    app.setApplicationName("Markdown Reader")

    window = QtWidgets.QMainWindow()
    window.setWindowTitle("Markdown Reader")
    window.resize(900, 650)

    central = QtWidgets.QWidget()
    layout = QtWidgets.QVBoxLayout(central)
    layout.setContentsMargins(0, 0, 0, 0)
    layout.setSpacing(0)

    embedded_menu_bar = QtWidgets.QMenuBar()
    embedded_menu_bar.setNativeMenuBar(False)
    embedded_menu_bar.setStyleSheet(
        "QMenuBar{background:#ffffff;border-bottom:1px solid #d0d7de;padding:2px 4px;}"
        "QMenuBar::item{padding:4px 10px;background:transparent;}"
        "QMenuBar::item:selected{background:#f3f4f6;border-radius:4px;}"
        "QMenu{background:#ffffff;border:1px solid #d0d7de;}"
        "QMenu::item{padding:5px 28px 5px 24px;}"
        "QMenu::item:selected{background:#f3f4f6;}"
    )

    action_bar = QtWidgets.QFrame()
    action_bar.setFrameShape(QtWidgets.QFrame.NoFrame)
    action_bar.setStyleSheet(
        "QFrame{background:#f6f8fa;border-bottom:1px solid #d0d7de;}"
        "QPushButton{padding:6px 12px;border:1px solid #d0d7de;border-radius:4px;background:#ffffff;}"
        "QPushButton:hover{background:#f3f4f6;}"
        "QPushButton:disabled{color:#8c959f;background:#f6f8fa;}"
    )
    action_layout = QtWidgets.QHBoxLayout(action_bar)
    action_layout.setContentsMargins(8, 8, 8, 8)
    action_layout.setSpacing(8)

    open_button = QtWidgets.QPushButton("Open")
    export_docx_button = QtWidgets.QPushButton("Export DOCX")
    export_pdf_button = QtWidgets.QPushButton("Export PDF")
    action_layout.addWidget(open_button)
    action_layout.addWidget(export_docx_button)
    action_layout.addWidget(export_pdf_button)
    action_layout.addStretch(1)

    viewer = QtWidgets.QTextBrowser()
    viewer.setOpenExternalLinks(True)
    viewer.setReadOnly(True)
    layout.addWidget(embedded_menu_bar)
    layout.addWidget(action_bar)
    layout.addWidget(viewer, 1)
    window.setCentralWidget(central)
    status = window.statusBar()

    current_path: Path | None = None
    blocks: list[Block] = []

    def set_empty_state() -> None:
        viewer.setHtml(empty_state_html())
        status.showMessage("Ready")

    def open_file() -> None:
        nonlocal current_path, blocks
        file_name, _selected_filter = QtWidgets.QFileDialog.getOpenFileName(
            window,
            "Open Markdown File",
            str(Path.home()),
            "Markdown files (*.md *.markdown *.mdown *.mkd);;Text files (*.txt);;All files (*)",
        )
        if not file_name:
            return

        path = Path(file_name)
        try:
            content = read_text_file(path)
        except OSError as exc:
            QtWidgets.QMessageBox.critical(window, "Open failed", f"Could not open file:\n{exc}")
            return

        current_path = path
        blocks = parse_markdown(content)
        viewer.setHtml(blocks_to_html(blocks, path.stem))
        status.showMessage(str(path))
        window.setWindowTitle(f"Markdown Reader - {path.name}")

    def ask_export_path(extension: str, label: str) -> Path | None:
        stem = current_path.stem if current_path else "markdown_export"
        file_name, _selected_filter = QtWidgets.QFileDialog.getSaveFileName(
            window,
            "Export",
            str(Path.home() / f"{stem}{extension}"),
            f"{label} (*{extension});;All files (*)",
        )
        if not file_name:
            return None
        path = Path(file_name)
        if path.suffix.lower() != extension:
            path = path.with_suffix(extension)
        return path

    def export_docx_action() -> None:
        if not blocks:
            QtWidgets.QMessageBox.information(window, "Nothing to export", "Open a Markdown file first.")
            return
        path = ask_export_path(".docx", "Word document")
        if not path:
            return
        try:
            write_docx(path, blocks, current_path.stem if current_path else "Markdown export")
        except OSError as exc:
            QtWidgets.QMessageBox.critical(window, "Export failed", f"Could not export DOCX:\n{exc}")
            return
        status.showMessage(f"Exported DOCX: {path}")

    def export_pdf_action() -> None:
        if not blocks:
            QtWidgets.QMessageBox.information(window, "Nothing to export", "Open a Markdown file first.")
            return
        path = ask_export_path(".pdf", "PDF document")
        if not path:
            return
        try:
            write_pdf(path, blocks, current_path.stem if current_path else "Markdown export")
        except OSError as exc:
            QtWidgets.QMessageBox.critical(window, "Export failed", f"Could not export PDF:\n{exc}")
            return
        status.showMessage(f"Exported PDF: {path}")

    window.menuBar().setNativeMenuBar(True)
    native_file_menu = window.menuBar().addMenu("&File")
    embedded_file_menu = embedded_menu_bar.addMenu("&File")

    open_action = QtGui.QAction("&Open...", window)
    open_action.setShortcut(QtGui.QKeySequence.Open)
    open_action.triggered.connect(open_file)
    native_file_menu.addAction(open_action)
    embedded_file_menu.addAction(open_action)
    open_button.clicked.connect(open_file)

    native_file_menu.addSeparator()
    embedded_file_menu.addSeparator()

    export_docx = QtGui.QAction("Export as &DOCX...", window)
    export_docx.triggered.connect(export_docx_action)
    native_file_menu.addAction(export_docx)
    embedded_file_menu.addAction(export_docx)
    export_docx_button.clicked.connect(export_docx_action)

    export_pdf = QtGui.QAction("Export as &PDF...", window)
    export_pdf.triggered.connect(export_pdf_action)
    native_file_menu.addAction(export_pdf)
    embedded_file_menu.addAction(export_pdf)
    export_pdf_button.clicked.connect(export_pdf_action)

    native_file_menu.addSeparator()
    embedded_file_menu.addSeparator()

    exit_action = QtGui.QAction("E&xit", window)
    exit_action.setShortcut(QtGui.QKeySequence.Quit)
    exit_action.triggered.connect(app.quit)
    native_file_menu.addAction(exit_action)
    embedded_file_menu.addAction(exit_action)

    set_empty_state()
    window.show()
    QtCore.QTimer.singleShot(250, open_file)
    return app.exec()


def main() -> None:
    if QtWidgets is not None:
        raise SystemExit(run_qt_app())

    if tk is None:
        script_path = Path(__file__).resolve()
        project_root = script_path.parents[1]
        fallback_candidates = [
            project_root / ".venv" / "bin" / "python",
            project_root / ".venv" / "Scripts" / "python.exe",
            Path("/usr/bin/python3"),
        ]
        for fallback in fallback_candidates:
            if fallback.exists() and Path(sys.executable).resolve() != fallback:
                try:
                    completed = subprocess.run([str(fallback), str(script_path)])
                    raise SystemExit(completed.returncode)
                except OSError:
                    continue
        raise SystemExit(
            "Tkinter is not available in this Python interpreter. "
            "Install dependencies with ./install.sh or .\\install.ps1, then run: markdown_reader"
        )

    root = tk.Tk()
    MarkdownReaderApp(root)
    root.mainloop()


if __name__ == "__main__":
    main()
