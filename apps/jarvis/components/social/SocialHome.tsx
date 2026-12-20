'use client';

import type { SocialPlatform, SocialUnlinkedPost } from '@homefy/contracts/social';
import { Link2, Link2Off, MessageCircle } from 'lucide-react';
import { useState } from 'react';
import { errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import {
  parsePostId,
  PLATFORM_LABEL,
  useDeactivateLink,
  useLinkPost,
  useSocialOverview,
} from '@/lib/social';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { useAllProducts } from '../pipeline/queries';
import { Button } from '../ui/button';
import { PageHead } from '../ui/page-head';
import { ErrorState, Skeleton, StaleBanner } from '../ui/states';

/**
 * A tela Social (M15; ADR-073): quem comenta a palavra num post recebe no direct o link do produto DAQUELE post. O dono liga cada post ao produto;
 * ligar é a aprovação. Comentário num anúncio criado pelo Alfred já sabe o produto (não precisa ligar). Curta e escaneável (pedido do dono).
 */
export function SocialHome() {
  const overview = useSocialOverview();
  const stale = useJarvisStore(selectIsStale);
  const [prefill, setPrefill] = useState<{ platform: SocialPlatform; postId: string } | null>(null);

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4">
      <PageHead
        eyebrow="Operação"
        title="Social"
        description={
          overview.data
            ? `Comentou "${overview.data.keywords.join('", "')}" → recebe o link do produto do post no direct.`
            : 'Comentou a palavra → recebe o link do produto do post no direct.'
        }
      />
      {stale ? <StaleBanner /> : null}
      {overview.isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : overview.isError ? (
        <ErrorState error={overview.error} onRetry={() => void overview.refetch()} />
      ) : (
        <>
          <p className="text-sm text-dim" data-testid="social-sent">
            Enviados nas últimas 24 h: <strong>{overview.data.sentLast24h}</strong> de{' '}
            {overview.data.dailyCap}
          </p>
          <Unlinked posts={overview.data.unlinked} onPick={setPrefill} />
          <LinkForm
            key={prefill ? `${prefill.platform}:${prefill.postId}` : 'new'}
            prefill={prefill}
          />
          <Links />
        </>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-(--radius-card) border border-border bg-surface p-4 shadow-card">
      <h2 className="text-base font-medium">{title}</h2>
      {children}
    </section>
  );
}

function Unlinked({
  posts,
  onPick,
}: {
  posts: readonly SocialUnlinkedPost[];
  onPick: (p: { platform: SocialPlatform; postId: string }) => void;
}) {
  if (posts.length === 0) return null;
  return (
    <Section title="Sem produto — gente esperando o link">
      <ul className="flex flex-col gap-2" data-testid="social-unlinked">
        {posts.map((p) => (
          <li
            key={`${p.platform}:${p.postId}`}
            className="flex flex-wrap items-center justify-between gap-2 text-sm"
          >
            <span className="min-w-0 break-all">
              <MessageCircle aria-hidden className="mr-1 inline size-4" />
              {PLATFORM_LABEL[p.platform]} · post {p.postId} · <strong>{p.waiting}</strong>{' '}
              esperando · {formatDateTime(p.lastCommentAt)}
            </span>
            <Button
              size="sm"
              variant="primary"
              onClick={() => onPick({ platform: p.platform, postId: p.postId })}
            >
              Escolher produto
            </Button>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function LinkForm({ prefill }: { prefill: { platform: SocialPlatform; postId: string } | null }) {
  const link = useLinkPost();
  const products = useAllProducts(null);
  const [platform, setPlatform] = useState<SocialPlatform>(prefill?.platform ?? 'instagram');
  const [post, setPost] = useState(prefill?.postId ?? '');
  const [productId, setProductId] = useState('');
  const postId = parsePostId(post);
  const live = products.products.filter((p) => !p.removed && p.shopifyStatus === 'ACTIVE');

  return (
    <Section title="Ligar post → produto">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (postId && productId) link.mutate({ platform, postId, productId });
        }}
      >
        <div className="flex flex-wrap gap-2">
          {(['instagram', 'facebook'] as const).map((p) => (
            <Button
              key={p}
              size="sm"
              variant={platform === p ? 'primary' : 'secondary'}
              aria-pressed={platform === p}
              onClick={() => setPlatform(p)}
            >
              {PLATFORM_LABEL[p]}
            </Button>
          ))}
        </div>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-xs font-medium">ID do post</span>
          <input
            value={post}
            onChange={(e) => setPost(e.target.value)}
            placeholder="17890000000000000"
            className="rounded-(--radius-control) border border-border bg-bg p-2 text-sm"
            data-testid="social-post-id"
          />
          {post !== '' && postId === null ? (
            <span className="text-xs text-attention">
              Link do Instagram não traz o ID. Espere o primeiro comentário: o post aparece em “Sem
              produto”.
            </span>
          ) : null}
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-xs font-medium">Produto (só os ativos na loja)</span>
          <select
            value={productId}
            onChange={(e) => setProductId(e.target.value)}
            className="rounded-(--radius-control) border border-border bg-bg p-2 text-sm"
            data-testid="social-product"
          >
            <option value="">Escolha…</option>
            {live.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="submit"
            variant="primary"
            disabled={!postId || !productId || link.isPending}
            data-testid="social-link-submit"
          >
            <Link2 aria-hidden className="size-4" />
            Ligar
          </Button>
          {link.isError ? (
            <span role="alert" className="text-sm text-attention">
              {errorMessage(link.error)}
            </span>
          ) : null}
          {link.isSuccess ? (
            <span role="status" className="text-sm text-dim" data-testid="social-link-ok">
              Ligado.{' '}
              {link.data.willReply > 0 ? `${link.data.willReply} vão receber o link agora.` : ''}
            </span>
          ) : null}
        </div>
      </form>
    </Section>
  );
}

function Links() {
  const overview = useSocialOverview();
  const deactivate = useDeactivateLink();
  const links = overview.data?.links ?? [];
  return (
    <Section title="Posts ligados">
      {links.length === 0 ? (
        <p className="text-sm text-dim">Nenhum ainda.</p>
      ) : (
        <ul className="flex flex-col gap-2" data-testid="social-links">
          {links.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className={`min-w-0 break-all ${l.active ? '' : 'text-dim line-through'}`}>
                {PLATFORM_LABEL[l.platform]} · {l.postId} → <strong>{l.productTitle}</strong> ·{' '}
                {l.replied}/{l.comments} enviados
                {l.productLive ? '' : ' · produto fora do ar (ninguém recebe)'}
              </span>
              {l.active ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={deactivate.isPending}
                  onClick={() => deactivate.mutate(l.id)}
                >
                  <Link2Off aria-hidden className="size-4" />
                  Desligar
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
