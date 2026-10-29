'use client';

/** O modo da casca para os componentes de cliente (a faixa de status, a barra inferior): o servidor o decide uma vez por página. */
import { createContext, useContext, type ReactNode } from 'react';
import { DEFAULT_LAYOUT, type LayoutMode } from './layout';

const LayoutContext = createContext<LayoutMode>(DEFAULT_LAYOUT);

export function LayoutProvider({ layout, children }: { layout: LayoutMode; children: ReactNode }) {
  return <LayoutContext.Provider value={layout}>{children}</LayoutContext.Provider>;
}

export const useLayout = (): LayoutMode => useContext(LayoutContext);
