'use client';

import { DEPARTMENTS } from '@/lib/departments';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { PageHead } from '../ui/page-head';
import { ErrorState, Skeleton, StaleBanner } from '../ui/states';
import { DepartmentPanel } from './DepartmentPanel';
import { useDepartments } from './queries';

/**
 * A aba System Control (M12; ADR-054 ponto 1): sete blocos, um por departamento, cada um com os números da área e os cartões que esperam o dono.
 * A ordem é a do caminho do produto. Com a conexão em tempo real caída as respostas ficam desativadas (§12.2).
 */
export function SystemControl() {
  const stale = useJarvisStore(selectIsStale);
  const query = useDepartments();
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-4 pt-5 sm:px-6 sm:pt-7">
      <PageHead
        eyebrow="Operação por departamento"
        title="System Control"
        description="Os números de cada área e o que espera a sua resposta. Sem dado real, o número diz “sem dados”."
      />
      {stale ? <StaleBanner /> : null}
      {query.isPending ? (
        <div className="flex flex-col gap-3" data-testid="sc-loading" aria-busy>
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <div data-testid="sc-departments" className="flex flex-col gap-4">
          {DEPARTMENTS.map((department) => {
            const view = query.data.departments.find((d) => d.id === department.id);
            return view ? (
              <DepartmentPanel
                key={department.id}
                department={department}
                view={view}
                disabled={stale}
              />
            ) : null;
          })}
        </div>
      )}
    </div>
  );
}
