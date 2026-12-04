export interface Trick2StockItem {
  company_name: string;
  nse_symbol: string;
}

export interface PrioritizedTrick2Stock<T extends Trick2StockItem = Trick2StockItem> {
  company_name: string;
  nse_symbol: string;
  isCommon: boolean;
  originalIndex: number;
  raw?: T;
}

export function normalizeTrick2Symbol(symbol: string): string {
  return String(symbol || "")
    .trim()
    .toUpperCase()
    .replace(/^NSE:/, "")
    .replace(/\.NS$/, "");
}

export function prioritizeCommonStocks<T extends Trick2StockItem>(
  primary: T[],
  secondary: T[],
  enabled: boolean = true
): Array<T & { isCommon: boolean; originalIndex: number }> {
  const secondarySet = new Set(
    enabled ? secondary.map((s) => normalizeTrick2Symbol(s.nse_symbol)) : []
  );

  return primary
    .map((stock, index) => ({
      ...stock,
      isCommon: enabled && secondarySet.has(normalizeTrick2Symbol(stock.nse_symbol)),
      originalIndex: index,
    }))
    .sort(
      (a, b) =>
        Number(b.isCommon) - Number(a.isCommon) || a.originalIndex - b.originalIndex
    );
}
