'use client';

import type {
  SocialPlatform,
  SocialPostsSync,
  SocialPostView,
  SocialUnlinkedPost,
} from '@homefy/contracts/social';
import { ExternalLink, Link2, Link2Off, MessageCircle, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { errorMessage } from '@/lib/api';
import { formatDateTime, formatTime } from '@/lib/format';
import {
  MEDIA_KIND_LABEL,
  parsePostId,
  PLATFORM_LABEL,
  useDeactivateLink,
  useLinkPost,
  useRefreshPosts,
  useSocialOverview,
} from '@/lib/social';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { useAllProducts } from '../pipeline/queries';
import { Button } from '../ui/button';
import { PageHead } from '../ui/page-head';
import { ErrorState, Skeleton, StaleBanner } from '../ui/states';

/**
 * A tela Social (M15; ADR-073, ADR-074): quem comenta a palavra num post recebe no direct o link do produto DAQUELE post. O ClickUp publica; o
 * Alfred lê os posts publicados (token só de leitura) e a tela lista cada um com a escolha do produto. Ligar é a aprovação. O id colado à mão fica
 * como reserva. Curta e escaneável (pedido do dono).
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
          <Published posts={overview.data.posts} sync={overview.data.postsSync} />
          <Unlinked
            posts={overview.data.unlinked.filter(
              (u) =>
                !overview.data.posts.some(
                  (p) => p.platform === u.platform && p.postId === u.postId,
                ),
            )}
            onPick={setPrefill}
          />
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

function useLiveProducts() {
  const products = useAllProducts(null);
  return products.products.filter((p) => !p.removed && p.shopifyStatus === 'ACTIVE');
}

function SyncStatus({ sync }: { sync: SocialPostsSync }) {
  if (sync.state === 'off') {
    return (
      <span className="text-attention" data-testid="social-sync-off">
        Leitura desligada. Cole o token de LEITURA da Página em Conexões → Direct automático.
      </span>
    );
  }
  return (
    <span className="text-dim" data-testid="social-sync">
      {sync.syncedAt ? `Lido às ${formatTime(sync.syncedAt)}` : 'Ainda não lido'} · a cada 30 min
    </span>
  );
}

/** Os posts publicados (pelo ClickUp ou não), mais novos primeiro; cada um com o produto ligado ou a escolha. */
function Published({ posts, sync }: { posts: readonly SocialPostView[]; sync: SocialPostsSync }) {
  const refresh = useRefreshPosts();
  const live = useLiveProducts();
  return (
    <Section title="Posts publicados">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <SyncStatus sync={sync} />
        <Button
          size="sm"
          variant="secondary"
          disabled={sync.state === 'off' || refresh.isPending}
          onClick={() => refresh.mutate()}
          data-testid="social-refresh"
        >
          <RefreshCw aria-hidden className="size-4" />
          Atualizar agora
        </Button>
      </div>
      {refresh.isError ? (
        <span role="alert" className="text-sm text-attention">
          {errorMessage(refresh.error)}
        </span>
      ) : null}
      {refresh.isSuccess ? (
        <span role="status" className="text-sm text-dim">
          Pedido. A lista se atualiza sozinha.
        </span>
      ) : null}
      {posts.length === 0 ? (
        <p className="text-sm text-dim">Nenhum post lido ainda.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border" data-testid="social-posts">
          {posts.map((p) => (
            <PostRow key={`${p.platform}:${p.postId}`} post={p} live={live} />
          ))}
        </ul>
      )}
    </Section>
  );
}

function PostRow({
  post,
  live,
}: {
  post: SocialPostView;
  live: readonly { id: string; title: string }[];
}) {
  const link = useLinkPost();
  const deactivate = useDeactivateLink();
  const [productId, setProductId] = useState('');
  const linked = post.link?.active ? post.link : null;
  const waiting = post.comments - post.replied;

  return (
    <li className="flex flex-col gap-2 py-3 text-sm" data-testid="social-post">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-dim">
        <strong className="text-text">{PLATFORM_LABEL[post.platform]}</strong>
        <span>{MEDIA_KIND_LABEL[post.mediaKind]}</span>
        <span>{formatDateTime(post.publishedAt)}</span>
        {post.comments > 0 ? (
          <span>
            <MessageCircle aria-hidden className="mr-1 inline size-3" />
            {post.replied}/{post.comments} enviados
          </span>
        ) : null}
        {post.permalink ? (
          <a
            href={post.permalink}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 underline"
          >
            <ExternalLink aria-hidden className="size-3" />
            Abrir
          </a>
        ) : null}
      </div>
      <p className="line-clamp-2 break-words">{post.caption || '(sem legenda)'}</p>
      {linked ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span data-testid="social-post-linked">
            <Link2 aria-hidden className="mr-1 inline size-4" />→{' '}
            <strong>{linked.productTitle}</strong>
            {linked.productLive ? '' : ' · produto fora do ar (ninguém recebe)'}
          </span>
          <Button
            size="sm"
            variant="ghost"
            disabled={deactivate.isPending}
            onClick={() => deactivate.mutate(linked.id)}
          >
            <Link2Off aria-hidden className="size-4" />
            Desligar
          </Button>
        </div>
      ) : (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (productId) {
              link.mutate({ platform: post.platform, postId: post.postId, productId });
            }
          }}
        >
          {waiting > 0 ? (
            <span className="text-attention">
              <strong>{waiting}</strong> esperando o link
            </span>
          ) : null}
          <select
            value={productId}
            onChange={(e) => setProductId(e.target.value)}
            aria-label="Produto deste post"
            className="min-w-0 flex-1 rounded-(--radius-control) border border-border bg-bg p-2 text-sm"
            data-testid="social-post-product"
          >
            <option value="">Escolha o produto…</option>
            {live.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
          <Button
            type="submit"
            size="sm"
            variant="primary"
            disabled={!productId || link.isPending}
            data-testid="social-post-link"
          >
            <Link2 aria-hidden className="size-4" />
            Ligar
          </Button>
          {link.isError ? (
            <span role="alert" className="text-attention">
              {errorMessage(link.error)}
            </span>
          ) : null}
        </form>
      )}
    </li>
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
    <Section title="Fora da lista — gente esperando o link">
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
  const live = useLiveProducts();
  const [platform, setPlatform] = useState<SocialPlatform>(prefill?.platform ?? 'instagram');
  const [post, setPost] = useState(prefill?.postId ?? '');
  const [productId, setProductId] = useState('');
  const postId = parsePostId(post);

  return (
    <Section title="Post fora da lista? Ligar pelo ID">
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
              Link do Instagram não traz o ID. Toque em “Atualizar agora”: o post aparece na lista.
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
