/** The folded model and backend settings under the connection line. */
export const CONNECTION_BODY_CLASS = 'vs-settings-connection-body';
/** The connection line, whose Manage button opens that fold. */
export const CONNECTION_LINE_CLASS = 'vs-settings-connection';

/** The part of an element this needs; real elements fit it. */
export interface FoldNode {
  parentElement: FoldNode | null;
  tagName?: string;
  open?: boolean;
  classList?: { contains(name: string): boolean };
}

/**
 * Opens every fold between a settings row and the page: details elements, and the connection
 * section (through openConnection), so a jump to the row lands on something visible.
 */
export function openFoldsAround(row: FoldNode, host: FoldNode, openConnection: () => void): void {
  let connection = false;
  for (let el = row.parentElement; el && el !== host; el = el.parentElement) {
    if (el.tagName === 'DETAILS') el.open = true;
    if (
      el.classList?.contains(CONNECTION_BODY_CLASS) ||
      el.classList?.contains(CONNECTION_LINE_CLASS)
    )
      connection = true;
  }
  if (connection) openConnection();
}
