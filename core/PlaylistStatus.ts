import { tr } from '../utils/i18n';

/** The status line under a playlist item in the batch import list. */
export function playlistItemStatus(
  isNew: boolean,
  canCreatePendingNote: boolean,
  videoId: string,
): string {
  const state = isNew
    ? tr('新增 · 将进入待处理', 'New · will be pending', '新規 · 未処理に追加')
    : canCreatePendingNote
      ? tr(
          '已在课程中 · 可补建待处理笔记',
          'Already in the course · can add a pending note',
          'コース登録済み · 未処理ノートを追加できます',
        )
      : tr(
          '已导入 · 不重复创建',
          'Already imported · not created again',
          '取り込み済み · 重複なし',
        );
  return `${state} · ${videoId}`;
}
