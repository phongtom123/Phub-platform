"use client";

import { useId, useRef, useState } from "react";
import { buildAdvancedQuery, parseAdvancedQuery, type AdvancedSearchDraft } from "@/lib/catalog/advanced-query";
import styles from "./CatalogAdvancedSearch.module.css";

type Props = { query: string; onApply: (query: string) => void; onClear: () => void; blockedReason?: string | null };
const emptyDraft = (): AdvancedSearchDraft => ({ mode: "AND", terms: [{ id: "initial", value: "", exclude: false }] });

export function CatalogAdvancedSearch(props: Props) {
  return <details className={styles.root} data-catalog-advanced-search>
    <summary className={styles.summary}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M4 7h16M4 17h16" /><circle cx="9" cy="7" r="3" fill="white" /><circle cx="15" cy="17" r="3" fill="white" /></svg>
      <span>Tìm kiếm nâng cao</span>
      <span className={styles.operators} aria-hidden="true"><span>AND</span><span>OR</span><span>NOT</span></span>
      {props.query.trim() && <span className={styles.applied}>Đang áp dụng</span>}
      <span className={styles.chevron} aria-hidden="true" />
    </summary>
    <div className={styles.body}><AdvancedSearchEditor key={props.query} {...props} /></div>
  </details>;
}

function AdvancedSearchEditor({ query, onApply, onClear, blockedReason }: Props) {
  const id = useId(), nextRow = useRef(0);
  const parsed = parseAdvancedQuery(query);
  const [draft, setDraftValue] = useState(() => parsed ?? emptyDraft());
  const [replaceCustom, setReplaceCustom] = useState(false);
  const custom = !!query.trim() && parsed === null && !replaceCustom;
  let validationError = "";
  try { buildAdvancedQuery(draft); }
  catch (cause) { validationError = cause instanceof Error ? cause.message : "Các điều kiện chưa hợp lệ."; }
  const setDraft = (next: AdvancedSearchDraft) => { setDraftValue(next); setReplaceCustom(true); };
  function updateRow(rowId: string, patch: Partial<AdvancedSearchDraft["terms"][number]>) {
    setDraft({ ...draft, terms: draft.terms.map(term => term.id === rowId ? { ...term, ...patch } : term) });
  }
  function addRow() {
    if (draft.terms.length >= 8) return;
    const rowId = `new-${++nextRow.current}`;
    setDraft({ ...draft, terms: [...draft.terms, { id: rowId, value: "", exclude: false }] });
    requestAnimationFrame(() => document.getElementById(`${id}-${rowId}`)?.focus());
  }
  return custom ? <div className={styles.custom}>
        <p>Bạn đang dùng một biểu thức tìm kiếm đã nhập. Biểu thức này được giữ nguyên khi lọc sản phẩm.</p>
        <code>{query}</code>
        <div className={styles.actions}><button type="button" onClick={() => setDraft(emptyDraft())}>Tạo bộ điều kiện mới</button><button type="button" disabled={!!blockedReason} onClick={onClear}>Xóa tìm kiếm nâng cao</button></div>
      </div> : <form aria-label="Tìm kiếm nâng cao sản phẩm" onSubmit={event => { event.preventDefault(); if (!validationError && !blockedReason) onApply(buildAdvancedQuery(draft)); }}>
        <div className={styles.heading}>
          <label className={styles.field}>Kết hợp các từ khóa bao gồm
            <select aria-label="Cách kết hợp điều kiện" value={draft.mode} onChange={event => setDraft({ ...draft, mode: event.target.value as "AND" | "OR" })}>
              <option value="AND">Tất cả điều kiện (AND)</option><option value="OR">Một trong các điều kiện (OR)</option>
            </select>
          </label>
          <p id={`${id}-hint`}>Mỗi dòng là một từ khóa hoặc cụm từ trong tên/SKU. Điều kiện <strong>Loại trừ (NOT)</strong> luôn loại sản phẩm khỏi toàn bộ kết quả.</p>
        </div>
        <div className={styles.conditions}>
          {draft.terms.map((term, index) => <div key={term.id} className={styles.condition}>
            <span className={styles.number} aria-hidden="true">{index + 1}</span>
            <label className={styles.field}>Điều kiện
              <select aria-label={`Loại điều kiện ${index + 1}`} value={term.exclude ? "exclude" : "include"} onChange={event => updateRow(term.id, { exclude: event.target.value === "exclude" })}>
                <option value="include">Bao gồm</option><option value="exclude">Loại trừ (NOT)</option>
              </select>
            </label>
            <label className={styles.field} htmlFor={`${id}-${term.id}`}>Từ khóa
              <input id={`${id}-${term.id}`} aria-label={`Từ khóa điều kiện ${index + 1}`} aria-describedby={`${id}-hint`} maxLength={100} value={term.value} onChange={event => updateRow(term.id, { value: event.target.value })} placeholder={term.exclude ? "Ví dụ: Laptop" : "Ví dụ: Intel hoặc RTX 4070"} />
            </label>
            <button className={styles.remove} type="button" aria-label={`Xóa điều kiện ${index + 1}`} title="Xóa điều kiện" disabled={draft.terms.length === 1} onClick={() => setDraft({ ...draft, terms: draft.terms.filter(item => item.id !== term.id) })}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
            </button>
          </div>)}
        </div>
        <button className={styles.add} type="button" disabled={draft.terms.length >= 8} onClick={addRow}><span aria-hidden="true">＋</span>Thêm điều kiện</button>
        {validationError && <p className={styles.error} role="alert">{validationError}</p>}
        {blockedReason && <p className={styles.error} role="alert">{blockedReason}</p>}
        <div className={styles.footer}>
          <span>Tối đa 8 điều kiện. Các bộ lọc sản phẩm phía trên vẫn được kết hợp.</span>
          <div className={styles.actions}>
            <button type="button" disabled={!!blockedReason} onClick={() => { setDraft(emptyDraft()); onClear(); }}>Xóa tìm kiếm nâng cao</button>
            <button className={styles.primary} type="submit" disabled={!!validationError || !!blockedReason}>Áp dụng tìm kiếm</button>
          </div>
        </div>
      </form>;
}
