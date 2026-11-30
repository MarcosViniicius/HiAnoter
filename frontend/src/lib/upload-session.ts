export interface UploadNote {
  key: string;
  filename: string;
  docType: string;
  contentText: string;
}

export function createUploadSession() {
  return {
    recordingId: null as string | null,
    files: new Set<File>(),
    notes: new Set<string>(),
    running: false,
    completed: false,
  };
}

export type UploadSession = ReturnType<typeof createUploadSession>;

export async function runUploadSession(session: UploadSession, options: {
  uploadAudio: () => Promise<{ id: string }>;
  files: File[];
  notes: UploadNote[];
  uploadFile: (recordingId: string, file: File) => Promise<unknown>;
  uploadNote: (recordingId: string, note: UploadNote) => Promise<unknown>;
  process?: (recordingId: string) => Promise<unknown>;
  onStep?: (step: "audio" | "file" | "note" | "process", label?: string) => void;
}): Promise<string> {
  if (session.running) throw new Error("O envio já está em andamento.");
  session.running = true;
  try {
    if (!session.recordingId) {
      options.onStep?.("audio");
      session.recordingId = (await options.uploadAudio()).id;
    }
    const id = session.recordingId;
    if (session.completed) return id;

    for (const file of options.files) {
      if (session.files.has(file)) continue;
      options.onStep?.("file", file.name);
      try {
        await options.uploadFile(id, file);
      } catch (error) {
        throw new Error(`Não foi possível anexar "${file.name}". ${error instanceof Error ? error.message : "Tente novamente."}`);
      }
      session.files.add(file);
    }
    for (const note of options.notes) {
      if (session.notes.has(note.key)) continue;
      options.onStep?.("note", note.filename);
      try {
        await options.uploadNote(id, note);
      } catch (error) {
        throw new Error(`Não foi possível salvar "${note.filename}". ${error instanceof Error ? error.message : "Tente novamente."}`);
      }
      session.notes.add(note.key);
    }
    if (options.process) {
      options.onStep?.("process");
      await options.process(id);
    }
    session.completed = true;
    return id;
  } finally {
    session.running = false;
  }
}
