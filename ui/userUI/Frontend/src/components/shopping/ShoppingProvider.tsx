"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { getProfile, listVouchers, ShoppingError } from "@/lib/shopping/client";
import {
  mergeStoredCarts,
  restoreCart,
  type StoredCartLine,
} from "@/lib/shopping/cart-storage";
import { getProductAvailability, readJson, validateProduct } from "@/lib/catalog/client";
import { bestVoucherForCart } from "@/lib/catalog/promotions";
import { productStock } from "@/lib/catalog/product-stock-store";
import { safeImageUrl } from "@/lib/catalog/types";
import type { CartLine, CustomerProfile, CustomerVouchers } from "@/lib/shopping/types";
import { normalizeVoucherCode } from "@/lib/shopping/voucher";
import styles from "./shopping.module.css";
import { getAvailability, MAX_QUANTITY } from "@/lib/shopping/availability";
import { automaticRefresh } from "@/lib/automaticRefresh";

function shouldLoadCustomerVouchers(pathname: string): boolean {
  return (
    pathname === "/"
    || pathname === "/main/landing"
    || pathname.startsWith("/main/product")
    || pathname === "/cart"
    || pathname.startsWith("/checkout")
  );
}

type AuthStatus = "loading" | "authenticated" | "guest" | "unavailable";
interface ShoppingState {
  customer: CustomerProfile | null;
  authStatus: AuthStatus;
  authMessage: string;
  lines: CartLine[];
  selectedLines: CartLine[];
  cartLoading: boolean;
  cartRestoring: boolean;
  addingProductIds: string[];
  notice: string;
  count: number;
  availability: Record<string, number>;
  stockError: string;
  taxRate: string | null;
  checkoutVoucher: string | null;
  voucherIsAuto: boolean;
  customerVouchers: CustomerVouchers | null;
  vouchersLoading: boolean;
  vouchersError: string;
  reloadVouchers: () => void;
  setCheckoutVoucher: (code: string | null) => void;
  rejectAutoVoucher: (code: string) => void;
  refreshStock: () => void;
  refreshSession: () => Promise<void>;
  add: (
    product: { id: string; sku?: string },
    quantity?: number,
  ) => Promise<boolean>;
  update: (sku: string, quantity: number) => void;
  remove: (sku: string) => void;
  clear: () => void;
  select: (sku: string, selected: boolean) => void;
  selectAll: () => void;
  deselectAll: () => void;
  completeOrder: (
    items: { sku: string; quantity: number }[],
    customerId: string,
  ) => void;
  refreshCart: () => Promise<void>;
  checkSelectedStock: () => Promise<boolean>;
  setNotice: (value: string) => void;
}
const ShoppingContext = createContext<ShoppingState | null>(null);
const GUEST_CART_OWNER = "__guest__";
const GUEST_CART_KEY = "phub-cart-guest-v1";
const EMPTY_AVAILABILITY: Record<string, number> = {};
const keyFor = (id: string) =>
  id === GUEST_CART_OWNER ? GUEST_CART_KEY : `phub-cart-v1:${id}`;

function readStoredCart(id: string): StoredCartLine[] {
  try {
    return restoreCart(JSON.parse(localStorage.getItem(keyFor(id)) || "[]"));
  } catch {
    return [];
  }
}

export function ShoppingProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [customer, setCustomer] = useState<CustomerProfile | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus>("loading");
  const [authMessage, setAuthMessage] = useState("");
  const [lines, setLines] = useState<CartLine[]>([]);
  const selectedLines = useMemo(() => lines.filter(line => line.selected !== false), [lines]);
  const [cartRestoring, setCartRestoring] = useState(false);
  const [addingProductIds, setAddingProductIds] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [manualVoucher, setManualVoucher] = useState<{ customerId: string; code: string | null } | null>(null);
  const [voucherRevision, setVoucherRevision] = useState(0);
  const [vouchersResult, setVouchersResult] = useState<{
    customerId: string;
    revision: number;
    data?: CustomerVouchers;
    error?: string;
  } | null>(null);
  const [rejectedAuto, setRejectedAuto] = useState<{ key: string; codes: string[] }>({ key: "", codes: [] });
  const shouldFetchVouchers = authStatus === "authenticated" && Boolean(customer?.customer_id) && shouldLoadCustomerVouchers(pathname);
  const currentVouchersResult = customer && vouchersResult?.customerId === customer.customer_id && vouchersResult.revision === voucherRevision
    ? vouchersResult
    : null;
  const customerVouchers = authStatus === "authenticated" ? currentVouchersResult?.data ?? null : null;
  const vouchersError = authStatus === "authenticated" ? currentVouchersResult?.error ?? "" : "";
  const vouchersLoading = shouldFetchVouchers && !currentVouchersResult;

  useEffect(() => {
    if (!shouldFetchVouchers || !customer?.customer_id || currentVouchersResult) return;
    const customerId = customer.customer_id;
    const controller = new AbortController();
    listVouchers(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setVouchersResult({ customerId, revision: voucherRevision, data });
        }
      })
      .catch((reason) => {
        if (!controller.signal.aborted) {
          setVouchersResult({
            customerId,
            revision: voucherRevision,
            error: reason instanceof Error ? reason.message : "Không tải được mã giảm giá.",
          });
        }
      });
    return () => controller.abort();
  }, [shouldFetchVouchers, customer?.customer_id, voucherRevision, currentVouchersResult]);

  const selectedSignature = useMemo(
    () => JSON.stringify(
      selectedLines
        .map(({ sku, quantity, unit_price, category_id, unavailable }) => [sku, quantity, unit_price, category_id ?? null, Boolean(unavailable)])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ),
    [selectedLines],
  );
  const autoRejectKey = JSON.stringify([customer?.customer_id ?? "", selectedSignature, voucherRevision]);
  const hasManualVoucher = Boolean(customer && manualVoucher?.customerId === customer.customer_id);
  const autoVoucher = useMemo(() => {
    if (hasManualVoucher || !customerVouchers || !selectedLines.length || selectedLines.some(line => line.unavailable)) {
      return null;
    }
    const excluded = rejectedAuto.key === autoRejectKey && rejectedAuto.codes.length
      ? new Set(rejectedAuto.codes)
      : undefined;
    return bestVoucherForCart(customerVouchers.items, selectedLines, excluded);
  }, [hasManualVoucher, customerVouchers, selectedLines, rejectedAuto, autoRejectKey]);
  const checkoutVoucher = hasManualVoucher
    ? manualVoucher!.code
    : autoVoucher;
  const voucherIsAuto = !hasManualVoucher && Boolean(autoVoucher);
  const [stockResult, setStockResult] = useState<{
    key: string; quantities: Record<string, number>; taxRate: string | null; error: string;
  } | null>(null);
  const [stockVersion, setStockVersion] = useState(0);
  const stockSignature = JSON.stringify(lines.map(line => line.sku).sort());
  const stockKey = JSON.stringify([stockSignature, stockVersion]);
  const currentStock = stockResult?.key === stockKey ? stockResult : null;
  const availability = currentStock?.quantities ?? EMPTY_AVAILABILITY;
  const taxRate = currentStock?.taxRate ?? null;
  const stockError = currentStock?.error ?? "";
  useEffect(() => {
    const skus: string[] = JSON.parse(stockSignature);
    const controller = new AbortController();
    if (!skus.length) return;
    const stop = automaticRefresh(async () => {
      try {
        const stock = await getAvailability(skus, controller.signal);
        if (!controller.signal.aborted) setStockResult({ key: stockKey, quantities: stock.quantities, taxRate: stock.taxRate, error: "" });
      } catch (cause) {
        if (!controller.signal.aborted) setStockResult({ key: stockKey, quantities: {}, taxRate: null,
          error: cause instanceof Error ? cause.message : "Chưa tải được tồn kho." });
      }
      return true;
    }, 60_000);
    return () => { controller.abort(); stop(); };
  }, [stockSignature, stockKey]);
  const owner = useRef<string | null>(null);
  const linesRef = useRef<CartLine[]>([]);
  const sessionGeneration = useRef(0);
  const cartGeneration = useRef(0);
  const adding = useRef(new Set<string>());
  const persist = useCallback((next: CartLine[]) => {
    linesRef.current = next;
    setLines(next);
    if (owner.current) {
      try {
        localStorage.setItem(
          keyFor(owner.current),
          JSON.stringify(
            next.map(({ product_id, sku, quantity, selected }) => ({
              product_id,
              sku,
              quantity,
              selected: selected !== false,
            })),
          ),
        );
      } catch {
        setNotice(
          "Không thể lưu giỏ trên trình duyệt; hãy giữ trang mở khi đặt hàng.",
        );
      }
    }
  }, []);
  const loadLines = useCallback(
    async (
      entries: { product_id: string; sku: string; quantity: number; selected?: boolean }[],
      id: string,
    ) => {
      const generation = ++cartGeneration.current;
      setCartRestoring(true);
      const next: CartLine[] = [];
      try {
        for (const entry of entries) {
          try {
            const product = validateProduct(
              await readJson(
                await fetch(
                  `/api/catalog/products/${encodeURIComponent(entry.product_id)}?include_inactive=true`,
                  { cache: "no-store" },
                ),
              ),
            );
            if (product.sku !== entry.sku) throw new Error("SKU changed");
            next.push({
              ...entry,
              category_id: product.category.id,
              name: product.name,
              image: safeImageUrl(product.images[0]?.url),
              unit_price: product.price,
              currency: product.currency,
              unavailable: product.is_active === false,
            });
          } catch {
            next.push({
              ...entry,
              name: entry.sku,
              image: "/images/catalog/product-placeholder.svg",
              unit_price: "0.00",
              currency: "VND",
              unavailable: true,
            });
          }
        }
        if (generation === cartGeneration.current && owner.current === id) {
          linesRef.current = next;
          setLines(next);
        }
      } catch {
        if (generation === cartGeneration.current && owner.current === id)
          setNotice(
            "Có sản phẩm không thể tải lại. Vui lòng kiểm tra hoặc xóa sản phẩm đó trước khi đặt hàng.",
          );
      } finally {
        if (generation === cartGeneration.current) setCartRestoring(false);
      }
    },
    [],
  );
  const refreshSession = useCallback(async () => {
    const generation = ++sessionGeneration.current;
    try {
      const profile = await getProfile();
      if (generation !== sessionGeneration.current) return;
      setCustomer(profile);
      setAuthStatus("authenticated");
      setAuthMessage("");
      const guestEntries = readStoredCart(GUEST_CART_OWNER);
      if (owner.current !== profile.customer_id || guestEntries.length > 0) {
        const accountEntries = readStoredCart(profile.customer_id);
        const entries = mergeStoredCarts(accountEntries, guestEntries);
        let guestTransferred = false;
        if (guestEntries.length > 0) {
          try {
            localStorage.setItem(
              keyFor(profile.customer_id),
              JSON.stringify(entries),
            );
            localStorage.removeItem(GUEST_CART_KEY);
            guestTransferred = true;
          } catch {
            setNotice(
              "Không thể chuyển giỏ hàng khách vào tài khoản trên trình duyệt này.",
            );
          }
        }
        owner.current = profile.customer_id;
        linesRef.current = [];
        setLines([]);
        await loadLines(entries, profile.customer_id);
        if (guestTransferred) {
          setNotice(
            `Đã chuyển ${guestEntries.length} sản phẩm từ giỏ hàng khách vào tài khoản.`,
          );
        } else if (guestEntries.length === 0) {
          setNotice("");
        }
      }
    } catch (error) {
      if (generation !== sessionGeneration.current) return;
      setCustomer(null);
      const guest = error instanceof ShoppingError && error.status === 401;
      setAuthStatus(guest ? "guest" : "unavailable");
      setAuthMessage(
        error instanceof Error
          ? error.message
          : "Không thể xác minh tài khoản. Vui lòng thử lại.",
      );
      if (guest) {
        if (owner.current !== GUEST_CART_OWNER) {
          owner.current = GUEST_CART_OWNER;
          linesRef.current = [];
          setLines([]);
          setNotice("");
          await loadLines(readStoredCart(GUEST_CART_OWNER), GUEST_CART_OWNER);
        }
      } else {
        owner.current = null;
        ++cartGeneration.current;
        linesRef.current = [];
        setLines([]);
        setCartRestoring(false);
      }
    }
  }, [loadLines]);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refreshSession();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [pathname, refreshSession]);
  useEffect(() => {
    const refresh = () => {
      void refreshSession();
    };
    window.addEventListener("focus", refresh);
    window.addEventListener("phub:session-changed", refresh);
    window.addEventListener("phub-auth-session", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("phub:session-changed", refresh);
      window.removeEventListener("phub-auth-session", refresh);
    };
  }, [refreshSession]);
  const add = async (product: { id: string; sku?: string }, quantity = 1) => {
    const id = owner.current;
    if (!id || !["authenticated", "guest"].includes(authStatus)) {
      setNotice(
        authMessage || "Đang xác minh tài khoản. Vui lòng thử lại.",
      );
      return false;
    }
    if (cartRestoring || adding.current.has(product.id)) return false;
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      setNotice("Vui lòng nhập số lượng là số nguyên lớn hơn 0.");
      return false;
    }
    const generation = cartGeneration.current;
    adding.current.add(product.id);
    setAddingProductIds([...adding.current]);
    try {
      const actual = validateProduct(
        await readJson(
          await fetch(
            `/api/catalog/products/${encodeURIComponent(product.id)}?include_inactive=true`,
            { cache: "no-store" },
          ),
        ),
      );
      if (owner.current !== id || cartGeneration.current !== generation) return false;
      if (actual.is_active === false) throw new Error("Sản phẩm đang tạm ngừng bán.");
      if (product.sku !== undefined && actual.sku !== product.sku)
        throw new Error("Sản phẩm đã thay đổi. Vui lòng chọn lại.");
      const before = linesRef.current.find((item) => item.sku === actual.sku);
      const requested = (before?.quantity || 0) + quantity;
      if (!Number.isSafeInteger(requested) || requested > MAX_QUANTITY) throw new Error("Số lượng quá lớn để xử lý. Vui lòng kiểm tra lại.");
      const available = await getProductAvailability(actual, requested);
      if (owner.current !== id || cartGeneration.current !== generation) return false;
      if (!available) throw new Error("Không đủ hàng trong kho cho số lượng yêu cầu (đã tính cả sản phẩm có trong giỏ).");
      const current = linesRef.current;
      const existing = current.find((item) => item.sku === actual.sku);
      if ((existing?.quantity || 0) + quantity !== requested)
        throw new Error("Số lượng trong giỏ vừa thay đổi. Vui lòng thử thêm lại.");
      if (!existing && current.length >= 100) throw new Error("Giỏ hàng đã đủ 100 sản phẩm khác nhau.");
      persist(
        existing
          ? current.map((item) =>
              item.sku === actual.sku
                ? {
                    ...item,
                    quantity: item.quantity + quantity,
                    category_id: actual.category.id,
                    name: actual.name,
                    image: safeImageUrl(actual.images[0]?.url),
                    unit_price: actual.price,
                    currency: actual.currency,
                    unavailable: false,
                    selected: true,
                  }
                : item,
            )
          : [
              ...current,
              {
                product_id: actual.id,
                sku: actual.sku,
                category_id: actual.category.id,
                quantity,
                selected: true,
                name: actual.name,
                image: safeImageUrl(actual.images[0]?.url),
                unit_price: actual.price,
                currency: actual.currency,
              },
            ],
      );
      setNotice("Đã thêm sản phẩm vào giỏ hàng.");
      return true;
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Không thể thêm sản phẩm.",
      );
      return false;
    } finally {
      adding.current.delete(product.id);
      setAddingProductIds([...adding.current]);
    }
  };
  const refreshCart = async () => {
    if (owner.current) await loadLines(linesRef.current, owner.current);
    setStockVersion(version => version + 1);
  };
  const checkSelectedStock = async () => {
    const id = owner.current;
    const generation = sessionGeneration.current;
    if (!id || cartRestoring || adding.current.size > 0 || !["authenticated", "guest"].includes(authStatus)) return false;
    const selected = linesRef.current.filter(line => line.selected !== false);
    if (!selected.length) return false;
    const selectionKey = (items: CartLine[]) => JSON.stringify(
      items.filter(line => line.selected !== false).map(line => [line.product_id, line.sku, line.quantity]),
    );
    const checkedSelection = selectionKey(selected);
    setNotice("");
    try {
      const availability = await Promise.all(selected.map(async line => {
        if (line.unavailable) throw new Error(`Không thể kiểm tra sản phẩm ${line.name || line.sku}. Vui lòng tải lại giỏ hàng.`);
        return getProductAvailability({ id: line.product_id, sku: line.sku }, line.quantity);
      }));
      if (owner.current !== id || sessionGeneration.current !== generation) return false;
      if (checkedSelection !== selectionKey(linesRef.current)) {
        throw new Error("Giỏ hàng vừa thay đổi. Vui lòng tiến hành đặt hàng lại để kiểm tra số lượng mới.");
      }
      const insufficient = selected.filter((_, index) => !availability[index]);
      if (insufficient.length) {
        throw new Error(`Không đủ hàng trong kho cho: ${insufficient.map(line => `${line.name || line.sku} (${line.quantity})`).join(", ")}. Vui lòng giảm số lượng hoặc bỏ chọn sản phẩm.`);
      }
      return true;
    } catch (error) {
      if (owner.current === id && sessionGeneration.current === generation) {
        setNotice(error instanceof Error ? error.message : "Không kiểm tra được tồn kho. Vui lòng thử lại.");
      }
      return false;
    }
  };
  const update = (sku: string, quantity: number) => {
    const limit = availability[sku];
    if (!Number.isInteger(quantity) || quantity < 1 || limit === undefined || limit === 0) return;
    quantity = Math.min(quantity, limit);
    persist(
      linesRef.current.map((item) =>
        item.sku === sku ? { ...item, quantity } : item,
      ),
    );
  };
  const remove = (sku: string) => {
    persist(linesRef.current.filter((item) => item.sku !== sku));
  };
  const clear = () => persist([]);
  const select = (sku: string, selected: boolean) => persist(
    linesRef.current.map(line => line.sku === sku ? { ...line, selected } : line),
  );
  const selectAll = () => persist(linesRef.current.map(line => ({ ...line, selected: true })));
  const deselectAll = () => persist(linesRef.current.map(line => ({ ...line, selected: false })));
  const completeOrder = (
    items: { sku: string; quantity: number }[],
    customerId: string,
  ) => {
    if (owner.current !== customerId) return;
    const quantities = new Map<string, number>();
    for (const item of items) quantities.set(item.sku, (quantities.get(item.sku) || 0) + item.quantity);
    // The committed order may reserve stock or consume a voucher use.
    for (const sku of quantities.keys()) productStock.reload(sku);
    setManualVoucher(null);
    setVoucherRevision(value => value + 1);
    persist(
      linesRef.current.flatMap((line) => {
        const remaining = line.quantity - (quantities.get(line.sku) || 0);
        return remaining > 0 ? [{ ...line, quantity: remaining }] : [];
      }),
    );
  };
  return (
    <ShoppingContext.Provider
      value={{
        customer,
        authStatus,
        authMessage,
        lines,
        selectedLines,
        // Checkout remains blocked until all additions finish, while product
        // buttons use only restoration and their own product's pending state.
        cartLoading: cartRestoring || addingProductIds.length > 0,
        cartRestoring,
        addingProductIds,
        availability,
        stockError,
        taxRate,
        checkoutVoucher,
        voucherIsAuto,
        customerVouchers,
        vouchersLoading,
        vouchersError,
        reloadVouchers: () => setVoucherRevision(value => value + 1),
        setCheckoutVoucher: (code) => {
          setManualVoucher(customer ? { customerId: customer.customer_id, code: normalizeVoucherCode(code) } : null);
        },
        rejectAutoVoucher: (code) => {
          const normalized = normalizeVoucherCode(code);
          if (!normalized) return;
          setRejectedAuto(current => {
            const existing = current.key === autoRejectKey ? current.codes : [];
            if (existing.includes(normalized)) return current;
            return { key: autoRejectKey, codes: [...existing, normalized] };
          });
        },
        refreshStock: () => setStockVersion(version => version + 1),
        notice,
        count: lines.reduce((sum, item) => sum + item.quantity, 0),
        refreshSession,
        add,
        update,
        remove,
        clear,
        select,
        selectAll,
        deselectAll,
        completeOrder,
        refreshCart,
        checkSelectedStock,
        setNotice,
      }}
    >
      {children}
      {notice && (
        <div role="status" className={styles.notice}>
          <span>{notice}</span>
          {authStatus === "guest" && (
            <Link href={`/auth/login?next=${encodeURIComponent(pathname)}`}>
              Đăng nhập
            </Link>
          )}
          <button
            type="button"
            aria-label="Đóng thông báo giỏ hàng"
            onClick={() => setNotice("")}
          >
            ×
          </button>
        </div>
      )}
    </ShoppingContext.Provider>
  );
}
export function useShopping() {
  const context = useContext(ShoppingContext);
  if (!context) throw new Error("ShoppingProvider missing");
  return context;
}
export function useOptionalShopping() {
  return useContext(ShoppingContext);
}
export function CustomerGate({ children }: { children: ReactNode }) {
  const shop = useShopping();
  if (shop.authStatus === "authenticated") return children;
  return (
    <div className={styles.gate} role="status">
      <p>
        {shop.authStatus === "loading"
          ? "Đang xác minh tài khoản…"
          : shop.authStatus === "guest"
            ? "Vui lòng đăng nhập để tiếp tục."
            : shop.authMessage}
      </p>
      {shop.authStatus === "guest" ? (
        <Link href="/auth/login">Đăng nhập</Link>
      ) : (
        <button
          type="button"
          onClick={() => void shop.refreshSession()}
          disabled={shop.authStatus === "loading"}
        >
          Thử lại
        </button>
      )}
    </div>
  );
}
