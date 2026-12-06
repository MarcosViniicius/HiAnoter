import type { Content, TDocumentDefinitions } from "pdfmake/interfaces";
import type { Recording, RecordingDocument } from "@/types";
import { api } from "./api";
import { formatTimestamp } from "./format";
import { isNativeApp, saveBlobToDevice, shareFile } from "./platform";
import { tr } from "./ui-language";

export type ExportSection = "summary" | "transcript" | "notes" | "links" | "images";
export type ExportFormat = "pdf" | "md";

const isImage = (doc: RecordingDocument) => doc.doc_type === "image";
const isLink = (doc: RecordingDocument) => ["url", "youtube"].includes(doc.doc_type);
const cleanName = (name: string) => name.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").replace(/^\.+|[. ]+$/g, "").slice(0, 100) || "hianoter";

export function getExportContent(recording: Recording, documents = recording.documents ?? []) {
  const transcript = recording.transcript_segments?.filter((segment) => segment.text.trim()).map((segment) =>
    `[${formatTimestamp(segment.start)}] ${segment.text.trim()}`).join("\n\n");
  return {
    summary: recording.summary_markdown?.trim() || "",
    tasks: recording.action_items ?? [],
    transcript: transcript || recording.raw_transcript?.trim() || "",
    notes: documents.filter((doc) => !isImage(doc) && !isLink(doc) && doc.content_text?.trim()),
    links: documents.filter(isLink),
    images: documents.filter(isImage),
  };
}

function sourceUrl(doc: RecordingDocument) {
  const value = doc.diagnostics?.source_url ?? doc.filename.match(/^https?:\/\/\S+$/i)?.[0] ??
    doc.content_text?.match(/^\[Link: (https?:\/\/[^\s\]]+)/)?.[1];
  try {
    const url = new URL(value || "");
    if (url.protocol === "http:" || url.protocol === "https:") return url.href;
  } catch { /* older extracts may have no URL */ }
  return null;
}

async function pdfImage(blob: Blob) {
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return {
      image: canvas.toDataURL("image/jpeg", 0.9),
      width: Math.min(485, canvas.width, 560 * canvas.width / canvas.height),
    };
  } finally { bitmap.close(); }
}

export async function exportSession(recording: Recording, documents: RecordingDocument[], selected: Set<ExportSection>, format: ExportFormat) {
  const content = getExportContent(recording, documents);
  const title = recording.title || tr("Gravação");
  const filename = cleanName(title);
  const markdown = [`# ${title}`];
  const pdf: Content[] = [{ text: title, style: "title" }];
  const attachments: Record<string, Uint8Array> = {};
  let omittedImages = 0;
  const heading = (label: string) => {
    markdown.push(`## ${label}`);
    pdf.push({ text: label, style: "heading", headlineLevel: 1 });
  };
  const paragraph = (value: string) => {
    markdown.push(value);
    pdf.push(...value.split(/\n\s*\n/).map((text) => ({
      text: text.replace(/^#{1,6}\s+/gm, "").replace(/\*\*([^*]+)\*\*/g, "$1"), margin: [0, 0, 0, 7] as [number, number, number, number],
    })));
  };
  if (selected.has("summary")) {
    heading(tr("Resumo"));
    if (content.summary) paragraph(content.summary);
    if (content.tasks.length) {
      markdown.push(content.tasks.map((task) => `- [ ] ${task}`).join("\n"));
      pdf.push({ ul: content.tasks });
    }
  }
  if (selected.has("transcript")) {
    heading(tr("Transcrição"));
    paragraph(content.transcript);
  }
  if (selected.has("notes")) {
    heading(tr("Notas e textos anexados"));
    for (const note of content.notes) {
      markdown.push(`### ${note.filename}`);
      pdf.push({ text: note.filename, bold: true });
      paragraph(note.content_text || "");
    }
  }
  if (selected.has("links")) {
    heading(tr("Links"));
    for (const link of content.links) {
      const url = sourceUrl(link);
      if (url) {
        markdown.push(`- ${link.filename}\n  <${url}>`);
        pdf.push({ text: link.filename, link: url, color: "#126657", decoration: "underline" });
      } else {
        paragraph(link.filename);
      }
    }
  }
  if (selected.has("images")) {
    heading(tr("Imagens anexadas"));
    for (const [index, doc] of content.images.entries()) {
      const blob = await api.originalDocument(recording.id, doc.id);
      if (format === "md") {
        const name = `${index + 1}-${cleanName(doc.filename)}`;
        attachments[`imagens/${name}`] = new Uint8Array(await blob.arrayBuffer());
        const alt = doc.filename.replace(/[\[\]\r\n]/g, " ");
        markdown.push(`![${alt}](imagens/${encodeURIComponent(name)})`);
      } else {
        try {
          pdf.push({ ...await pdfImage(blob), margin: [0, 8, 0, 0] });
        } catch {
          omittedImages++;
        }
        pdf.push({ text: doc.filename, color: "#53635f", fontSize: 9, margin: [0, 2, 0, 8] });
      }
    }
  }

  let blob: Blob;
  let extension: string = format;
  if (format === "pdf") {
    const [{ default: pdfMake }, { default: fonts }] = await Promise.all([
      import("pdfmake/build/pdfmake"), import("pdfmake/build/vfs_fonts"),
    ]);
    pdfMake.addVirtualFileSystem(fonts);
    const definition: TDocumentDefinitions = {
      info: { title, creator: "HiAnoter" },
      pageSize: "A4",
      pageMargins: [44, 44, 44, 46],
      defaultStyle: { font: "Roboto", fontSize: 11, color: "#222a27", lineHeight: 1.18 },
      styles: {
        title: { fontSize: 26, bold: true, margin: [0, 0, 0, 16] },
        heading: { fontSize: 15, bold: true, color: "#126657", margin: [0, 12, 0, 6] },
      },
      content: pdf,
    };
    blob = await pdfMake.createPdf(definition).getBlob();
  } else if (Object.keys(attachments).length) {
    const { strToU8, zipSync } = await import("fflate");
    attachments[`${filename}.md`] = strToU8(markdown.join("\n\n") + "\n");
    blob = new Blob([zipSync(attachments, { level: 0 })], { type: "application/zip" });
    extension = "zip";
  } else {
    blob = new Blob([markdown.join("\n\n") + "\n"], { type: "text/markdown;charset=utf-8" });
  }

  const outputName = `${filename}.${extension}`;
  if (isNativeApp()) {
    const uri = await saveBlobToDevice(blob, outputName);
    await shareFile(uri, outputName);
  } else {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = outputName;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  return omittedImages;
}
