import { Suspense } from 'react';
import { Pipeline } from '@/components/pipeline/Pipeline';
import { Skeleton } from '@/components/ui/states';

export const metadata = { title: 'Pipeline' };

export default function PipelinePage() {
  // `useSearchParams` (o filtro vem da URL) pede um limite de Suspense.
  return (
    <Suspense fallback={<Skeleton className="m-4 h-64" />}>
      <Pipeline />
    </Suspense>
  );
}
