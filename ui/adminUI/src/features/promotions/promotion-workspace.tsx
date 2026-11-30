"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { adminFetch, invalidateAdminCache, sameAdminData } from "@internal/lib/admin-fetch";
import { inlineChoiceLabel, inlineDraftValue, inlineOptions, inlinePatch, type DataColumn, type DataRow } from "@internal/lib/inline-table-data";
import { useAdminPolling } from "@internal/lib/use-admin-polling";
import { OrderSplitPane } from "../orders/order-split-pane";
import { ScrollableTable } from "../tables/scrollable-table";
import { PromotionBannerEditor, PromotionBannerPreview, type BannerEditorHandle } from "../forms/promotion-banner";
import { PromotionVouchers } from "./promotion-vouchers";
import { promotionScopes, type PromotionScope } from "./promotion-voucher-scope";
import { useOutsideCancel } from "./use-outside-cancel";
import pane from "../orders/order-drawer.module.css";
import styles from "./promotion-workspace.module.css";

type Resource = { name: string; writable: boolean; columns: DataColumn[]; keys: string[] };
type PromotionPage = { data: DataRow[]; total: number; page: number; page_size: number; filters?: Record<string, string> };
const labels: Record<string, string> = { ma_ctkm: "Mã chương trình", ten_chuong_trinh: "Tên chương trình", trang_thai: "Trạng thái",
  ngay_bat_dau: "Ngày bắt đầu", ngay_ket_thuc: "Ngày kết thúc", mo_ta: "Mô tả", nguoi_tao: "Người tạo", ngay_tao: "Ngày tạo" };
const label = (name: string) => labels[name] ?? name.replaceAll("_", " ");
const mainFields = ["ma_ctkm", "ten_chuong_trinh", "trang_thai"];
const recordKey = (row: DataRow) => JSON.stringify([row.ma_ctkm]);

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await adminFetch(`/api/backend/${path}`, options);
  const body = await response.json();
  if (!response.ok) {
    const detail = body?.detail;
    throw new Error(typeof detail === "string" ? detail : Array.isArray(detail) ? detail.map((item: { msg: string }) => item.msg).join("; ") : "Không tải được khuyến mãi.");
  }
  return body;
}

export function PromotionWorkspace() {
  const params = useSearchParams();
  const selected = params.get("key");
  const creating = params.get("new") === "1";
  const filters = params.get("filters") ?? "{}";
  const [resources, setResources] = useState<Resource[]>([]);
  const [result, setResult] = useState<PromotionPage | null>(null);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const previousSelection = useRef<string | null>(null);
  const locked = creating || busy;
  const [savedRow, setSavedRow] = useState<DataRow | null>(null);
  const meta = resources.find(item => item.name === "promotions");
  const vouchers = resources.find(item => item.name === "vouchers");
  let filterValues: Record<string, string> = {};
  try { filterValues = JSON.parse(filters); } catch { /* readList reports malformed filters. */ }
  const identity = JSON.stringify([page, search, filters, version]);
  const listParams = () => new URLSearchParams({ page: String(page), page_size: "20", q: search, filters });
  async function readList(signal: AbortSignal, cache: RequestCache): Promise<PromotionPage> {
    const body = await request<PromotionPage>(`data/promotions?${listParams()}`, { signal, cache });
    if (!Array.isArray(body.data) || !Number.isInteger(body.total)) throw new Error("Danh sách khuyến mãi không hợp lệ.");
    const expected = JSON.parse(filters);
    if (Object.entries(expected).some(([key, value]) => String(body.filters?.[key]) !== String(value))) throw new Error("API chưa xác nhận đúng bộ lọc khuyến mãi.");
    return body;
  }

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError("");
    Promise.all([request<Resource[]>("data/resources", { signal: controller.signal }), readList(controller.signal, "reload")])
      .then(([available, data]) => {
        if (controller.signal.aborted) return;
        if (!available.some(item => item.name === "promotions")) throw new Error("Bạn không có quyền xem khuyến mãi.");
        setResources(available); setResult(data);
      })
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Không tải được khuyến mãi."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [identity]);

  const pollError = useAdminPolling(identity, !locked && !loading && !error && Boolean(result), async (signal, canApply) => {
    const data = await readList(signal, "no-cache");
    if (canApply()) setResult(current => sameAdminData(current, data) ? current : data);
  });

  const row = selected ? result?.data.find(item => recordKey(item) === selected) ?? (savedRow && recordKey(savedRow) === selected ? savedRow : undefined) : result?.data[0];
  const activeKey = creating ? null : selected ?? (row ? recordKey(row) : null);
  function select(key: string | null, create = false) {
    if (locked) return;
    if (create) previousSelection.current = activeKey;
    const next = new URLSearchParams(window.location.search);
    next.delete("key"); next.delete("edit"); next.delete("new");
    if (key) next.set("key", key);
    if (create) next.set("new", "1");
    window.history.replaceState(null, "", `${window.location.pathname}${next.size ? `?${next}` : ""}`);
  }
  function onSaved(saved: DataRow) {
    setSavedRow(saved);
    setResult(current => current && { ...current, data: current.data.map(item => item.ma_ctkm === saved.ma_ctkm ? saved : item) });
    setBusy(false);
    const next = new URLSearchParams(window.location.search);
    next.delete("new"); next.delete("edit"); next.set("key", recordKey(saved));
    window.history.replaceState(null, "", `${window.location.pathname}?${next}`);
    invalidateAdminCache(); setVersion(value => value + 1);
  }

  return <section className={`live-data ${styles.page}`} aria-label="Quản lý khuyến mãi">
    <form className="live-tools" onSubmit={event => { event.preventDefault(); if (!locked) { setPage(1); setSearch(query.trim()); } }}>
      <input className="live-search" type="search" aria-label="Tìm chương trình khuyến mãi" placeholder="Tìm mã hoặc tên chương trình…" value={query} disabled={locked} onChange={event => setQuery(event.target.value)} />
      <button disabled={locked}>Tìm kiếm</button><button type="button" disabled={locked || loading} onClick={() => setVersion(value => value + 1)}>Làm mới</button>
      {meta && <select aria-label="Lọc trạng thái chương trình" value={filterValues?.trang_thai ?? ""} disabled={locked} onChange={event => {
        const values = { ...filterValues }; if (event.target.value) values.trang_thai = event.target.value; else delete values.trang_thai;
        const next = new URLSearchParams(window.location.search); next.delete("key"); next.delete("edit"); next.delete("new");
        if (Object.keys(values).length) next.set("filters", JSON.stringify(values)); else next.delete("filters");
        setPage(1); window.history.replaceState(null, "", `${window.location.pathname}${next.size ? `?${next}` : ""}`);
      }}><option value="">Tất cả trạng thái</option>{(meta.columns.find(column => column.name === "trang_thai")?.choices ?? []).map(choice => <option key={choice} value={choice}>{inlineChoiceLabel("trang_thai", choice)}</option>)}</select>}
      {meta?.writable && <button type="button" className="live-primary" disabled={locked} onClick={() => select(null, true)}>+ Thêm chương trình</button>}
    </form>
    {(error || pollError) && <p className="live-error" role="alert">{error || pollError} <button disabled={locked} onClick={() => setVersion(value => value + 1)}>Thử lại</button></p>}
    {loading && !meta ? <p role="status">Đang tải khuyến mãi…</p> : meta && <>
      <OrderSplitPane className={styles.workspace} preferenceKey="promotion" noun="khuyến mãi" listLabel="Danh sách chương trình khuyến mãi" defaultWidth={60}
        list={<div className={styles.list} aria-disabled={locked}>
          <ScrollableTable contained topRail={false} className={styles.table}>
            <table aria-label="Chương trình khuyến mãi"><thead><tr>{mainFields.map(name => <th key={name}>{label(name)}</th>)}</tr></thead>
              <tbody>{result?.data.map(item => <tr key={recordKey(item)} aria-selected={!creating && activeKey === recordKey(item)} className={!creating && activeKey === recordKey(item) ? styles.selected : ""} onClick={() => select(recordKey(item))}>
                <td><button type="button" className={pane.detailTrigger} disabled={locked} onClick={event => { event.stopPropagation(); select(recordKey(item)); }}>{item.ma_ctkm}</button></td>
                <td><button type="button" className={styles.name} disabled={locked} onClick={event => { event.stopPropagation(); select(recordKey(item)); }}>{item.ten_chuong_trinh}</button></td>
                <td><span className={`${styles.status} ${item.trang_thai === "HOAT_DONG" ? styles.active : ""}`}>{inlineChoiceLabel("trang_thai", item.trang_thai)}</span></td>
              </tr>)}</tbody></table>
            {!result?.data.length && <p className="live-note">Chưa có chương trình phù hợp.</p>}
          </ScrollableTable>
          <div className={styles.pagination}><span>{result?.total ?? 0} kết quả · Trang {page}</span><button disabled={locked || loading || page <= 1} onClick={() => setPage(value => value - 1)}>Trước</button><button disabled={locked || loading || page * 20 >= (result?.total ?? 0)} onClick={() => setPage(value => value + 1)}>Sau</button></div>
        </div>}
        detail={creating || activeKey ? <PromotionEditor key={creating ? "new" : activeKey} recordKey={activeKey} initialRow={creating ? undefined : row} meta={meta} vouchers={vouchers}
          onBusyChange={setBusy} onSaved={onSaved} onCancelCreate={() => {
            setBusy(false);
            const next = new URLSearchParams(window.location.search); next.delete("new"); next.delete("edit");
            if (previousSelection.current) next.set("key", previousSelection.current);
            window.history.replaceState(null, "", `${window.location.pathname}${next.size ? `?${next}` : ""}`);
          }} />
          : <div className={pane.drawer}><div className={pane.state}>Chọn hoặc thêm chương trình để xem thông tin khuyến mãi.</div></div>} />
    </>}
  </section>;
}

function PromotionEditor({ recordKey: key, initialRow, meta, vouchers, onBusyChange, onSaved, onCancelCreate }: {
  recordKey: string | null; initialRow?: DataRow; meta: Resource; vouchers?: Resource;
  onBusyChange: (busy: boolean) => void; onSaved: (row: DataRow) => void; onCancelCreate: () => void;
}) {
  const tabId = useId();
  type Tab = "INFO" | "ALL" | PromotionScope;
  const tabs: { id: Tab; label: string }[] = [{ id: "INFO", label: "Thông tin chương trình" }, { id: "ALL", label: "Tất cả voucher" }, ...promotionScopes];
  const [tab, setTab] = useState<Tab>(key && vouchers ? "ALL" : "INFO");
  const defaults = Object.fromEntries(meta.columns.filter(column => !column.generated && !column.system).map(column => [column.name, column.default]));
  const [row, setRow] = useState<DataRow | null>(initialRow ?? (key ? null : defaults));
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [bannerDirty, setBannerDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [ruleEditing, setRuleEditing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const banner = useRef<BannerEditorHandle>(null);
  const panel = useRef<HTMLElement>(null);
  const write = useRef<AbortController | null>(null);
  const dirty = Object.keys(draft).length > 0 || bannerDirty;
  const creating = key === null;
  const writable = meta.writable;
  const editable = meta.columns.filter(column => !column.generated && !column.system && (creating || !column.immutable));
  useOutsideCancel(panel, creating && !saving, onCancelCreate);

  useEffect(() => { onBusyChange(dirty || saving || ruleEditing); }, [dirty, saving, ruleEditing, onBusyChange]);
  useEffect(() => () => { write.current?.abort(); onBusyChange(false); }, [onBusyChange]);
  useEffect(() => {
    if (!key || initialRow) { if (initialRow) setRow(initialRow); return; }
    const controller = new AbortController();
    request<PromotionPage>(`data/promotions?key=${encodeURIComponent(key)}`, { signal: controller.signal, cache: "reload" })
      .then(body => {
        if (!body.data[0] || recordKey(body.data[0]) !== key) throw new Error("Không tìm thấy chương trình.");
        if (!controller.signal.aborted) setRow(body.data[0]);
      }).catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Không tải được chương trình."); });
    return () => controller.abort();
  }, [key, initialRow, revision]);

  function value(column: DataColumn) { return draft[column.name] ?? inlineDraftValue(column, row?.[column.name] ?? null); }
  function change(name: string, text: string) { setNotice(""); setDraft(current => ({ ...current, [name]: text })); }
  function field(column: DataColumn) {
    const disabled = saving || !writable || !editable.includes(column);
    const options = inlineOptions(column);
    return <label key={column.name}>{label(column.name)}{column.required && !disabled ? " *" : ""}
      {options.length ? <select value={value(column)} disabled={disabled} required={column.required} onChange={event => change(column.name, event.target.value)}><option value="">Chọn trạng thái</option>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
        : column.type === "text" ? <textarea rows={4} disabled={disabled} value={value(column)} onChange={event => change(column.name, event.target.value)} />
        : <input type={["datetime", "timestamptz"].includes(column.type) ? "datetime-local" : column.type === "int" ? "number" : "text"} step={column.type === "int" ? "1" : undefined}
          disabled={disabled} required={column.required && !disabled} value={value(column)} onChange={event => change(column.name, event.target.value)} />}
    </label>;
  }
  async function save(event: FormEvent) {
    event.preventDefault(); if (!row || saving || !writable) return;
    const controller = new AbortController(); write.current = controller;
    setSaving(true); setError(""); setNotice("");
    try {
      const patch: DataRow = creating ? {} : inlinePatch(meta.columns, meta.keys, row, draft, label);
      if (creating) for (const column of editable) {
        if (column.name === "ma_media_banner") continue;
        const text = value(column).trim();
        if (!text && column.required) throw new Error(`${label(column.name)} không được để trống.`);
        patch[column.name] = !text ? null : column.type === "int" ? Number(text) : ["datetime", "timestamptz"].includes(column.type) ? new Date(`${text}+07:00`).toISOString() : text;
      }
      if (bannerDirty) {
        if (!banner.current) throw new Error("Banner chưa sẵn sàng.");
        patch.ma_media_banner = await banner.current.prepare(controller.signal);
      }
      const start = patch.ngay_bat_dau ?? row.ngay_bat_dau;
      const end = patch.ngay_ket_thuc ?? row.ngay_ket_thuc;
      if (start && end && new Date(String(end)) <= new Date(String(start))) throw new Error("Ngày kết thúc phải sau ngày bắt đầu.");
      if (!Object.keys(patch).length) { setDraft({}); setNotice("Chưa có thay đổi."); return; }
      const body = await request<PromotionPage>(`data/promotions${key ? `?key=${encodeURIComponent(key)}` : ""}`, {
        method: creating ? "POST" : "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch), signal: controller.signal,
      });
      if (!body.data[0]?.ma_ctkm || (!creating && recordKey(body.data[0]) !== key)) throw new Error("Máy chủ chưa trả về đúng chương trình đã lưu.");
      if (controller.signal.aborted) return;
      setRow(body.data[0]); setDraft({}); setBannerDirty(false); setRevision(value => value + 1);
      setNotice("Đã lưu chương trình."); onSaved(body.data[0]);
    } catch (cause) { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Không lưu được chương trình."); }
    finally { if (!controller.signal.aborted) setSaving(false); }
  }
  return <section ref={panel} className={pane.drawer} aria-label="Thông tin chương trình khuyến mãi" data-promotion-detail-panel>
    <header className={pane.drawerHeader}><p>{creating ? "Thêm chương trình" : `Chương trình #${row?.ma_ctkm ?? ""}`}</p><h2>{creating ? "Chương trình khuyến mãi mới" : row?.ten_chuong_trinh ?? "Thông tin khuyến mãi"}</h2></header>
    <div className={styles.tabs} role="tablist" aria-label="Phạm vi khuyến mãi">
      {tabs.map((item, index) => <button key={item.id} type="button" role="tab" id={`${tabId}-${item.id}`} className={styles.tab}
        aria-selected={tab === item.id} aria-controls={`${tabId}-${item.id === "INFO" ? "info" : "vouchers"}`} tabIndex={tab === item.id ? 0 : -1}
        disabled={dirty || saving || ruleEditing || (item.id !== "INFO" && (creating || !vouchers))}
        onClick={() => setTab(item.id)} onKeyDown={event => {
          const direction = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
          const next = event.key === "Home" ? tabs[0] : event.key === "End" ? tabs[tabs.length - 1] : direction ? tabs[(index + direction + tabs.length) % tabs.length] : null;
          if (!next) return;
          const button = document.getElementById(`${tabId}-${next.id}`) as HTMLButtonElement | null;
          if (!button || button.disabled) return;
          event.preventDefault(); setTab(next.id); button.focus();
        }}>{item.label}</button>)}
    </div>
    <div className={pane.drawerBody}>
      {error && <p className="live-error" role="alert">{error}{!row && <button onClick={() => setRevision(value => value + 1)}>Thử lại</button>}</p>}
      {!row ? <p role="status">Đang tải chương trình…</p> : <>
        <div role="tabpanel" id={`${tabId}-info`} aria-labelledby={`${tabId}-INFO`} hidden={tab !== "INFO"} className={styles.tabPanel}>
        <form className={styles.form} onSubmit={save} aria-label="Thông tin chương trình">
          <fieldset disabled={saving || ruleEditing}><legend>Thông tin chương trình</legend><div className={styles.grid}>
            {creating && <label>Mã chương trình<input disabled value="Tự động cấp khi lưu" /></label>}
            {meta.columns.filter(column => mainFields.includes(column.name) && !(creating && column.name === "ma_ctkm")).map(field)}
          </div></fieldset>
          <fieldset disabled={saving || ruleEditing}><legend>Chi tiết chương trình</legend><div className={styles.grid}>
            {meta.columns.filter(column => !mainFields.includes(column.name) && column.name !== "ma_media_banner").map(field)}
          </div></fieldset>
          {meta.columns.some(column => column.name === "ma_media_banner") && (writable ? <PromotionBannerEditor key={`banner:${revision}`} ref={banner} value={draft.ma_media_banner ?? String(row.ma_media_banner ?? "")} disabled={saving || ruleEditing}
            onChange={id => change("ma_media_banner", id)} onDirty={setBannerDirty} /> : <PromotionBannerPreview mediaId={String(row.ma_media_banner ?? "")} name={String(row.ten_chuong_trinh ?? "")} />)}
          {notice && <p role="status" className="live-note">{notice}</p>}
          {dirty && <p className={styles.hint}>Lưu hoặc hủy thay đổi để chọn chương trình khác.</p>}
          {writable && <div className={styles.actions}><button className="live-primary" disabled={saving || ruleEditing || (!creating && !dirty)}>{saving ? "Đang lưu…" : "Lưu chương trình"}</button>
            <button type="button" disabled={saving || ruleEditing} onClick={() => { setDraft({}); setBannerDirty(false); setError(""); setNotice(""); setRevision(value => value + 1); if (creating) onCancelCreate(); }}>Hủy thay đổi</button></div>}
        </form>
        {creating && <p className="live-note">Lưu chương trình để thêm các quy tắc khuyến mãi ngay tại đây.</p>}
        </div>
        {!creating && vouchers && tab !== "INFO" && <div role="tabpanel" id={`${tabId}-vouchers`} aria-labelledby={`${tabId}-${tab}`} className={styles.tabPanel}>
          <PromotionVouchers key={tab} promotionId={Number(row.ma_ctkm)} writable={vouchers.writable} inline disabled={dirty || saving} onEditingChange={setRuleEditing} scope={tab === "ALL" ? undefined : tab} />
          <p className={styles.hint}>Voucher kết hợp nhiều điều kiện có thể xuất hiện ở nhiều tab phạm vi.</p>
        </div>}
      </>}
    </div>
  </section>;
}
