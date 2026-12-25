import * as fs from "node:fs";
import * as path from "node:path";

const DATA_DIR = path.resolve(process.cwd(), "data");
const MEMORY_FILE = path.join(DATA_DIR, "memory.json");

export interface MemoryEntry {
  key: string;
  value: string;
  category: string;
  updatedAt: string;
}

function loadMemories(): MemoryEntry[] {
  if (!fs.existsSync(MEMORY_FILE)) return [];
  try {
    const raw = fs.readFileSync(MEMORY_FILE, "utf-8").trim();
    return raw ? (JSON.parse(raw) as MemoryEntry[]) : [];
  } catch {
    return [];
  }
}

function persistMemories(entries: MemoryEntry[]): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(MEMORY_FILE, JSON.stringify(entries, null, 2), "utf-8");
}

export function saveMemory(
  key: string,
  value: string,
  category = "preference",
): MemoryEntry {
  const entries = loadMemories();
  const cleanKey = key.trim().toLowerCase().replace(/\s+/g, "_");
  const now = new Date().toISOString();

  const existingIdx = entries.findIndex((e) => e.key === cleanKey);
  const record: MemoryEntry = {
    key: cleanKey,
    value: value.trim(),
    category: category.trim() || "general",
    updatedAt: now,
  };

  if (existingIdx >= 0) {
    entries[existingIdx] = record;
  } else {
    entries.push(record);
  }

  persistMemories(entries);
  return record;
}

export function recallMemory(query: string): MemoryEntry[] {
  const entries = loadMemories();
  const cleanQuery = query.trim().toLowerCase();

  if (!cleanQuery || cleanQuery === "*" || cleanQuery === "all") {
    return entries.slice(-15);
  }

  const terms = cleanQuery.split(/\s+/).filter(Boolean);
  const scored = entries
    .map((entry) => {
      const haystack =
        `${entry.key} ${entry.value} ${entry.category}`.toLowerCase();
      const hits = terms.filter((t) => haystack.includes(t)).length;
      return { entry, hits };
    })
    .filter((item) => item.hits > 0)
    .sort((a, b) => b.hits - a.hits);

  return scored.length > 0
    ? scored.map((s) => s.entry).slice(0, 10)
    : entries.slice(-10);
}

export function getStartupMemorySummary(): string {
  const entries = loadMemories();
  if (entries.length === 0) return "None saved yet.";
  return entries
    .map((e) => `- [${e.category}] ${e.key}: ${e.value}`)
    .join("\n");
}
