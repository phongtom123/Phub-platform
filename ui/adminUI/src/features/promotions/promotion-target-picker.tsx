"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Ellipsis, X } from "lucide-react";
import { adminFetch } from "@internal/lib/admin-fetch";
import type { DataRow } from "@internal/lib/inline-table-data";
import styles from "./promotion-target-picker.module.css";

const PAGE_SIZE = 10;
const MAX_TARGETS = 100;
const targets = {
  customer: { resource: "customers", idField: "ma_kh", nameField: "ten_kh", noun: "khách hàng", label: "Khách hàng được chỉ định",
    instructions: "Đối chiếu tên, mã khách và số điện thoại để chọn đúng người.",
    searchLabel: "Tìm tên, mã hoặc số điện thoại khách hàng", placeholder: "Nhập tên, mã khách hoặc số điện thoại…" },
  product: { resource: "products", idField: "sku", nameField: "ten_sp", noun: "sản phẩm", label: "Các sản phẩm được chọn",
    instructions: "Đối chiếu tên, mã sản phẩm và SKU để chọn đúng sản phẩm.",
    searchLabel: "Tìm tên, mã sản phẩm hoặc SKU", placeholder: "Nhập tên, mã sản phẩm hoặc SKU…" },
} as const;
type TargetKind = keyof typeof targets;
type TargetPage = { data: DataRow[]; total: number; filters?: Record<string, string> };
type PickerProps = { values: string[]; onChange: (values: string[]) => void; disabled: boolean };

async function readTargets(kind: TargetKind, params: URLSearchParams, signal: AbortSignal): Promise<TargetPage> {
  const target = targets[kind];
  const response = await adminFetch(`/api/backend/data/${target.resource}?${params}`, { signal, cache: "no-cache" });
  const body = await response.json();
  if (!response.ok) throw new Error(typeof body?.detail === "string" ? body.detail : `Không tải được danh sách ${target.noun}.`);
  if (!Array.isArray(body?.data) || !Number.isSafeInteger(body.total) || body.total < 0 ||
      body.data.some((row: DataRow) => !row || typeof row[target.idField] !== "string" || !row[target.idField] || typeof row[target.nameField] !== "string")) {
    throw new Error(`Danh sách ${target.noun} không hợp lệ.`);
  }
  return body;
}

export function PromotionCustomerPicker(props: PickerProps) { return <PromotionTargetPicker {...props} kind="customer" />; }
export function PromotionProductPicker(props: PickerProps) { return <PromotionTargetPicker {...props} kind="product" />; }

function PromotionTargetPicker({ values, onChange, disabled, kind }: PickerProps & { kind: TargetKind }) {
  const target = targets[kind];
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<(TargetPage & { key: string }) | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [names, setNames] = useState<Record<string, string>>({});
  const knownNames = useRef<Record<string, string>>({});
  const [nameError, setNameError] = useState("");
  const [nameRetry, setNameRetry] = useState(0);
  const selectionKey = JSON.stringify(values);
  const requestKey = JSON.stringify([search, page, version]);
  const current = result?.key === requestKey && query.trim() === search ? result : null;
  const searching = loading || query.trim() !== search || (!current && !error);

  function remember(row: DataRow) {
    const targetId = String(row[target.idField]), name = String(row[target.nameField]);
    knownNames.current[targetId] = name;
    setNames(current => current[targetId] === name ? current : { ...current, [targetId]: name });
  }

  // Resolve saved IDs independently of the current search/page. Products are saved by SKU,
  // while the products resource's primary key is ma_sp, so look up an exact SKU filter.
  useEffect(() => {
    const controller = new AbortController();
    const queue: string[] = JSON.parse(selectionKey).filter((targetId: string) => !knownNames.current[targetId]);
    setNameError("");
    async function worker() {
      while (queue.length && !controller.signal.aborted) {
        const targetId = queue.shift()!;
        try {
          const params = new URLSearchParams(kind === "customer" ? { key: JSON.stringify([targetId]) } : { filters: JSON.stringify({ sku: targetId }), page_size: "1" });
          const body = await readTargets(kind, params, controller.signal);
          const row = body.data.find(item => item[target.idField] === targetId);
          if (!row) throw new Error(`Chưa tìm được tên của một số ${target.noun} đã chọn.`);
          if (!controller.signal.aborted) remember(row);
        } catch (cause) {
          if (!controller.signal.aborted) setNameError(cause instanceof Error ? cause.message : `Chưa tải được tên ${target.noun}.`);
        }
      }
    }
    void Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
    return () => controller.abort();
  }, [kind, selectionKey, nameRetry, target]);

  useEffect(() => {
    if (!open) return;
    dialog.current?.showModal();
    searchInput.current?.focus();
    return () => dialog.current?.close();
  }, [open]);

  useEffect(() => {
    if (!open || query.trim() === search) return;
    const timer = setTimeout(() => { setSearch(query.trim()); setPage(1); }, 250);
    return () => clearTimeout(timer);
  }, [open, query, search]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true); setError(""); setResult(null);
    const params = new URLSearchParams({ page: String(page), page_size: String(PAGE_SIZE), q: search });
    if (kind === "customer") params.set("filters", JSON.stringify({ luu_tru_luc: "ACTIVE" }));
    readTargets(kind, params, controller.signal).then(body => {
      if (kind === "customer" && (body.filters?.luu_tru_luc !== "ACTIVE" || body.data.some(row => row.luu_tru_luc != null))) throw new Error("Máy chủ chưa lọc đúng khách hàng đang sử dụng.");
      if (!controller.signal.aborted) { body.data.forEach(remember); setResult({ ...body, key: requestKey }); }
    }).catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : `Không tìm được ${target.noun}.`); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [kind, open, search, page, version, target, requestKey]);

  function show() {
    if (disabled || values.length >= MAX_TARGETS) return;
    setQuery(""); setSearch(""); setPage(1); setOpen(true);
  }
  function choose(row: DataRow) {
    const targetId = String(row[target.idField]);
    if (disabled || values.length >= MAX_TARGETS || values.includes(targetId)) return;
    remember(row); onChange([...values, targetId]); setOpen(false);
  }
  function submitSearch() { setPage(1); setSearch(query.trim()); }

  return <div className={styles.picker}>
    <label htmlFor={`${id}-selected`}>{target.label}</label>
    <div className={styles.field}>
      <input id={`${id}-selected`} readOnly disabled={disabled} placeholder={`Chọn ${target.noun}…`} value={values.map(targetId => names[targetId] ?? targetId).join(", ")}
        onClick={show} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); show(); } }} />
      <button ref={trigger} type="button" className={styles.lookupButton} aria-label={`Tìm và chọn ${target.noun}`} title={`Tìm và chọn ${target.noun}`}
        aria-haspopup="dialog" aria-controls={`${id}-dialog`} disabled={disabled || values.length >= MAX_TARGETS} onClick={show}><Ellipsis size={22} aria-hidden="true" /></button>
    </div>
    <ul className={styles.selected} aria-label={`${target.noun} đã chọn`}>{values.map(targetId => <li key={targetId}>
      <span><strong>{names[targetId] ?? targetId}</strong><small>{kind === "product" ? `SKU: ${targetId}` : targetId}</small></span>
      <button type="button" disabled={disabled} aria-label={`Bỏ ${names[targetId] ?? targetId} (${targetId})`} onClick={() => onChange(values.filter(value => value !== targetId))}>Bỏ</button>
    </li>)}</ul>
    {!values.length && <p>Chưa chọn {target.noun}. Bấm nút ba chấm để tìm và chọn.</p>}
    {nameError && <p className="live-error" role="alert">{nameError} <button type="button" disabled={disabled} onClick={() => setNameRetry(value => value + 1)}>Tải lại tên {target.noun}</button></p>}
    <dialog ref={dialog} id={`${id}-dialog`} className={styles.dialog} aria-labelledby={`${id}-title`}
      onClose={() => { setOpen(false); trigger.current?.focus(); }} onClick={event => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) setOpen(false);
      }}>
      <header className={styles.header}><div><h2 id={`${id}-title`}>Tìm và chọn {target.noun}</h2><p>{target.instructions}</p></div>
        <button type="button" aria-label={`Đóng tìm ${target.noun}`} onClick={() => setOpen(false)}><X size={20} aria-hidden="true" /></button></header>
      <div className={styles.search}>
        <input ref={searchInput} type="search" aria-label={target.searchLabel} placeholder={target.placeholder} value={query}
          onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); submitSearch(); } }} />
        <button type="button" onClick={submitSearch}>Tìm kiếm</button>
      </div>
      <div className={styles.results} aria-busy={searching}>
        {searching ? <p role="status">Đang tìm {target.noun}…</p> : error ? <p className="live-error" role="alert">{error} <button type="button" onClick={() => setVersion(value => value + 1)}>Thử lại</button></p>
          : !current?.data.length ? <p role="status">Không tìm thấy {target.noun} phù hợp.</p> : <ul aria-label={`Kết quả tìm ${target.noun}`}>{current.data.map(row => <li key={String(row[target.idField])}>
            <div><strong>{row[target.nameField]}</strong>{kind === "customer" ? <><small>Mã khách: {row.ma_kh}</small><small>Số điện thoại: {row.sdt || "Chưa có"}</small></>
              : <><small>SKU: {row.sku}</small><small>Mã sản phẩm: {row.ma_sp}</small></>}</div>
            <button type="button" disabled={disabled || values.includes(String(row[target.idField])) || values.length >= MAX_TARGETS}
              aria-label={`Chọn ${row[target.nameField]} (${row[target.idField]})`} onClick={() => choose(row)}>{values.includes(String(row[target.idField])) ? "Đã chọn" : "Chọn"}</button>
          </li>)}</ul>}
      </div>
      <footer className={styles.footer}><span>{current?.total ?? 0} kết quả · Trang {page}</span>
        <button type="button" disabled={searching || page <= 1} onClick={() => setPage(value => value - 1)}>Trước</button>
        <button type="button" disabled={searching || page * PAGE_SIZE >= (current?.total ?? 0)} onClick={() => setPage(value => value + 1)}>Sau</button>
      </footer>
    </dialog>
  </div>;
}
