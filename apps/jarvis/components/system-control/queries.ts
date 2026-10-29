'use client';

/** O System Control lê `GET /api/departments` (M12); o SSE invalida `['departments']` quando um cartão ou um dado de área muda. */
import { DepartmentsResponse } from '@homefy/contracts';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';

export function useDepartments() {
  return useQuery({
    queryKey: ['departments'],
    queryFn: () => apiGet('/api/departments', DepartmentsResponse),
  });
}
