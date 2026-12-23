/**
 * Client-side movements pagination: 10 rows per page, in memory, after filter and sort.
 * Pure helpers so slicing, range copy, reset and empty-page clamp stay provable without a DOM.
 */

export const MOVEMENT_PAGE_SIZE = 10;

export function getMovementTotalPages(total: number, pageSize = MOVEMENT_PAGE_SIZE): number {
	if (!Number.isFinite(total) || total <= 0) return 1;
	return Math.max(1, Math.ceil(total / pageSize));
}

export function clampMovementPage(page: number, total: number, pageSize = MOVEMENT_PAGE_SIZE): number {
	const totalPages = getMovementTotalPages(total, pageSize);
	if (!Number.isFinite(page)) return 1;
	return Math.min(Math.max(1, Math.trunc(page)), totalPages);
}

export function sliceMovementPage<T>(rows: readonly T[], page: number, pageSize = MOVEMENT_PAGE_SIZE): T[] {
	const current = clampMovementPage(page, rows.length, pageSize);
	const start = (current - 1) * pageSize;
	return rows.slice(start, start + pageSize);
}

export interface MovementPaginationView {
	page: number;
	totalPages: number;
	start: number;
	end: number;
	total: number;
	showPagination: boolean;
	rangeLabel: string;
	pageLabel: string;
}

export function getMovementPaginationView(
	total: number,
	page: number,
	pageSize = MOVEMENT_PAGE_SIZE,
): MovementPaginationView {
	const safeTotal = Number.isFinite(total) && total > 0 ? Math.trunc(total) : 0;
	const current = clampMovementPage(page, safeTotal, pageSize);
	const totalPages = getMovementTotalPages(safeTotal, pageSize);
	const start = safeTotal === 0 ? 0 : (current - 1) * pageSize + 1;
	const end = Math.min(current * pageSize, safeTotal);
	return {
		page: current,
		totalPages,
		start,
		end,
		total: safeTotal,
		showPagination: safeTotal > pageSize,
		rangeLabel: safeTotal === 0 ? "Mostrando 0 de 0" : `Mostrando ${start}–${end} de ${safeTotal}`,
		pageLabel: `Página ${current} de ${totalPages}`,
	};
}

/** Filter, search, sort or cycle changes always return to page 1; otherwise clamp an emptied page. */
export function reconcileMovementPage(page: number, total: number, reset: boolean): number {
	if (reset) return 1;
	return clampMovementPage(page, total);
}
