/**
 * How a review question is graded. A question with choices is checked against its answer; a
 * short-answer question cannot be checked by comparing text (a right answer in other words would
 * be marked wrong), so the reader sees the answer and says whether they had it.
 */
export type QuestionGrading = 'choice' | 'self';

export function questionGrading(item: { choices?: string[] }): QuestionGrading {
  return item.choices?.length ? 'choice' : 'self';
}

export function answersMatch(actual: string, expected: string): boolean {
  return normalizeAnswer(actual) === normalizeAnswer(expected);
}

function normalizeAnswer(value: string): string {
  return String(value || '')
    .normalize('NFKC')
    .trim()
    .replace(/^[A-HＡ-Ｈ][.、:：)\]]\s*/i, '')
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase();
}
