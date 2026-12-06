'use client';

/** One live snapshot for the whole app: market, the visitor's balances and loans. Polled, shared. */
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { readBalances, readMarket, readMyLoans, usePoll, type Balances, type LoanRow, type Market } from './data';
import { useAppWallet } from './wallet';

export interface AppData {
  market: Market | null;
  balances: Balances | null;
  loans: LoanRow[] | null;
  loansLoading: boolean;
  error: string | null;
  refresh: () => void;
  /** Loans with a rescue round open right now. */
  rescuing: LoanRow[];
}

const Ctx = createContext<AppData | null>(null);

export function AppDataProvider({ children }: { children: ReactNode }) {
  const { address } = useAppWallet();
  const market = usePoll(readMarket, 4000, []);
  const balances = usePoll(address ? () => readBalances(address) : null, 6000, [address]);
  const loans = usePoll(address ? () => readMyLoans(address) : null, 5000, [address]);

  const value = useMemo<AppData>(() => {
    const list = loans.data;
    return {
      market: market.data,
      balances: balances.data,
      loans: list,
      loansLoading: loans.loading,
      error: market.error ?? loans.error ?? balances.error,
      refresh: () => {
        market.refresh();
        balances.refresh();
        loans.refresh();
      },
      rescuing: (list ?? []).filter((l) => l.openRoundId !== 0n),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [market.data, market.error, balances.data, balances.error, loans.data, loans.error, loans.loading]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAppData(): AppData {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAppData must be used inside AppDataProvider');
  return v;
}
