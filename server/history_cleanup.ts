import type { DatabaseWrapper } from './sqlite';

export function hasSiblingFileWithName(files: Iterable<{ id: string; name: string }>, fileId: string, fileName: string): boolean {
  for (const file of files) {
    if (file.id !== fileId && file.name === fileName) return true;
  }
  return false;
}

export async function purgeHistoryRowsForFile(
  db: Pick<DatabaseWrapper, 'run'>,
  fileId: string,
  fileName: string,
  hasSiblingSameName: boolean,
) {
  if (hasSiblingSameName) {
    return db.run('DELETE FROM history_data WHERE file_id = ?', [fileId]);
  }
  // Legacy rows created before file_id existed can only be matched by name,
  // and only when no other active file still owns that filename.
  return db.run('DELETE FROM history_data WHERE file_id = ? OR (file_id IS NULL AND file_name = ?)', [fileId, fileName]);
}

export async function clearPartialUploadHistory(db: Pick<DatabaseWrapper, 'run'>, fileId: string) {
  return db.run('DELETE FROM history_data WHERE file_id = ?', [fileId]);
}
