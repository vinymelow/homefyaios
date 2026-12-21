'use client';

import type { ProductSummary } from '@homefy/contracts';
import {
  SOCIAL_PLATFORMS,
  SOCIAL_SKIP_REASONS,
  type SocialPlatform,
  type SocialPostView,
} from '@homefy/contracts/social';
import { Link2, Link2Off, MessageCircle } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useState } from 'react';
import { errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { labelOf } from '@/lib/lookup';
import { SOCIAL_SKIP } from '@/lib/social-labels';
import {
  parsePostLink,
  PLATFORM_LABEL,
  POST_ID,
  useLinkPost,
  useProductSearch,
  useSocialPosts,
  useUnlinkPost,
  UTM_CONTENT,
} from '@/lib/social';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { Button } from '../ui/button';
import { PageHead } from '../ui/page-head';
import { EmptyState, ErrorState, Skeleton, StaleBanner } from '../ui/states';

/**
 * A tela Social (M15; ADR-073; T-1609): quem comenta `I WANT` num post ligado recebe a DM com o link do produto. O dono liga o post a um
 * produto ("Ligar post" abre um cartão em Decisões) e acompanha aqui o que aconteceu: comentários com a palavra, DMs enviadas e puladas (com o
 * motivo) e quantas DMs saíram hoje contra o teto. Nada é enviado daqui: quem manda a DM é o executor X6 (INV-001).
 */
export function SocialHome() {
  const posts = useSocialPosts();
  const stale = useJarvisStore(selectIsStale);

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4">
      <PageHead
        eyebrow="Operação"
        title="Social"
        description="Quem comenta I WANT num post ligado recebe a DM com o link do produto. Você liga o post; o resto é automático."
      />
      {stale ? <StaleBanner /> : null}
      <LinkPostForm />
      {posts.isPending ? (
        <div className="flex flex-col gap-3" data-testid="social-loading">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : posts.isError ? (
        <ErrorState error={posts.error} onRetry={() => void posts.refetch()} />
      ) : (
        <>
          <TodayMeter sent={posts.data.sentToday} cap={posts.data.dailyCap} />
          {posts.data.posts.length === 0 ? (
            <EmptyState title="Nenhum post ligado ainda">
              Ligue o primeiro post acima. Depois de aprovado, os comentários começam a contar aqui.
            </EmptyState>
          ) : (
            <ul className="flex flex-col gap-3" aria-label="Posts ligados">
              {posts.data.posts.map((post) => (
                <PostCard key={post.linkId} post={post} />
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

/** DMs de hoje contra o teto de `social.yaml`. No teto, as próximas ficam puladas até amanhã (fuso do dono). */
function TodayMeter({ sent, cap }: { sent: number; cap: number }) {
  const full = sent >= cap;
  const percent = Math.min(100, Math.round((sent / cap) * 100));
  return (
    <section
      aria-label="DMs de hoje"
      data-testid="social-today"
      className="flex flex-col gap-2 rounded-(--radius-card) border border-border bg-surface p-4 shadow-card"
    >
      <p className="flex items-baseline justify-between gap-3 text-sm">
        <span className="font-medium">DMs hoje</span>
        <span className="tabular-nums">
          {sent} de {cap}
        </span>
      </p>
      <div
        role="meter"
        aria-label="DMs hoje"
        aria-valuemin={0}
        aria-valuemax={cap}
        aria-valuenow={Math.min(sent, cap)}
        className="h-2 w-full overflow-hidden rounded-full bg-surface-2"
      >
        <div
          className={full ? 'h-full bg-attention' : 'h-full bg-accent'}
          style={{ width: `${percent}%` }}
        />
      </div>
      {full ? (
        <p role="status" className="text-sm text-attention" data-testid="social-cap-reached">
          Teto do dia atingido: as próximas DMs ficam puladas até amanhã.
        </p>
      ) : null}
    </section>
  );
}

function PostCard({ post }: { post: SocialPostView }) {
  const unlink = useUnlinkPost();
  const stale = useJarvisStore(selectIsStale);
  const active = post.unlinkedAt === null;
  const reasons = SOCIAL_SKIP_REASONS.filter((r) => (post.skippedBy[r] ?? 0) > 0);
  const headingId = `post-${post.linkId}`;

  return (
    <li
      aria-labelledby={headingId}
      data-testid={`post-${post.linkId}`}
      className="flex flex-col gap-3 rounded-(--radius-card) border border-border bg-surface p-4 shadow-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={headingId} className="text-base font-medium break-words">
            {post.productTitle}
          </h2>
          <p className="text-xs break-all text-dim">
            {PLATFORM_LABEL[post.platform]} · post {post.postId}
          </p>
        </div>
        <span
          data-testid={`post-state-${post.linkId}`}
          className={active ? 'text-xs font-medium text-ok' : 'text-xs font-medium text-dim'}
        >
          {active ? 'Ativo' : 'Desligado'}
        </span>
      </div>

      <dl className="grid grid-cols-3 gap-2 text-center">
        <Stat label="Pediram" value={post.matched} testId={`matched-${post.linkId}`} />
        <Stat label="DMs enviadas" value={post.sent} testId={`sent-${post.linkId}`} />
        <Stat label="Puladas" value={post.skipped} testId={`skipped-${post.linkId}`} />
      </dl>

      {reasons.length > 0 ? (
        <ul className="flex flex-col gap-1 text-sm" data-testid={`reasons-${post.linkId}`}>
          {reasons.map((reason) => (
            <li key={reason} className="flex justify-between gap-3">
              <span className="text-attention">{labelOf(SOCIAL_SKIP, reason)}</span>
              <span className="tabular-nums">{post.skippedBy[reason]}</span>
            </li>
          ))}
        </ul>
      ) : null}

      <p className="text-xs break-all text-dim">
        Link da DM: <span className="text-text">{post.link}</span>
      </p>
      <p className="text-xs text-dim">
        Ligado em {formatDateTime(post.linkedAt)}
        {post.unlinkedAt ? ` · desligado em ${formatDateTime(post.unlinkedAt)}` : ''}
      </p>

      {active ? (
        <div className="flex flex-col gap-1">
          {unlink.isSuccess ? (
            <p
              role="status"
              className="text-sm text-dim"
              data-testid={`unlink-sent-${post.linkId}`}
            >
              Pedido enviado: o post é desligado em instantes.
            </p>
          ) : (
            <div>
              <Button
                variant="secondary"
                size="sm"
                disabled={stale || unlink.isPending}
                data-testid={`unlink-${post.linkId}`}
                onClick={() => unlink.mutate(post.linkId)}
              >
                <Link2Off aria-hidden className="size-4" />
                Desligar
              </Button>
            </div>
          )}
          {unlink.isError ? (
            <p role="alert" className="text-sm text-attention">
              {errorMessage(unlink.error)}
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function Stat({ label, value, testId }: { label: string; value: number; testId: string }) {
  return (
    <div className="flex flex-col rounded-(--radius-control) bg-surface-2 p-2">
      <dt className="text-xs text-dim">{label}</dt>
      <dd className="text-lg font-medium tabular-nums" data-testid={testId}>
        {value}
      </dd>
    </div>
  );
}

/**
 * "Ligar post": cola o link (ou o id) do post, escolhe o produto; o link com a UTM sai do catálogo na API. O Facebook costuma trazer o id no
 * link; o do Instagram traz um código, e o Alfred acha o id na conta quando o dono aprova o cartão (G-243). O id colado à mão vale mais.
 */
function LinkPostForm() {
  const link = useLinkPost();
  const stale = useJarvisStore(selectIsStale);
  const ids = useId();

  const [pasted, setPasted] = useState('');
  const [platform, setPlatform] = useState<SocialPlatform>('instagram');
  const [postId, setPostId] = useState('');
  const [search, setSearch] = useState('');
  const [product, setProduct] = useState<ProductSummary | null>(null);
  const [utm, setUtm] = useState('');
  const [sent, setSent] = useState(false);

  const parsed = parsePostLink(pasted);
  const query = useDebounced(product ? '' : search, 250);
  const products = useProductSearch(query);
  const idOk = POST_ID.test(postId.trim());
  // Reel do Instagram colado só pelo link: vai o código (G-243), a não ser que o dono cole o id.
  const byCode = postId.trim() === '' && platform === 'instagram' && parsed.shortcode !== null;
  const utmOk = utm.trim() === '' || UTM_CONTENT.test(utm.trim());
  const ready = (idOk || byCode) && utmOk && product !== null;
  const needsId = pasted.trim() !== '' && parsed.postId === null && !byCode;

  const onPaste = (value: string): void => {
    setPasted(value);
    setSent(false);
    const read = parsePostLink(value);
    if (read.platform) setPlatform(read.platform);
    if (read.postId) setPostId(read.postId);
  };

  const submit = (): void => {
    if (!ready || product === null) return;
    link.mutate(
      {
        platform,
        postId: byCode ? null : postId.trim(),
        shortcode: byCode ? parsed.shortcode : null,
        productId: product.id,
        utmContent: utm.trim() === '' ? null : utm.trim(),
        postUrl: parsed.url,
      },
      {
        onSuccess: () => {
          setSent(true);
          setPasted('');
          setPostId('');
          setSearch('');
          setProduct(null);
          setUtm('');
        },
      },
    );
  };

  return (
    <section
      aria-labelledby={`${ids}-title`}
      data-testid="link-post"
      className="flex flex-col gap-3 rounded-(--radius-card) border border-border bg-surface p-4 shadow-card"
    >
      <h2 id={`${ids}-title`} className="flex items-center gap-2 text-base font-medium">
        <MessageCircle aria-hidden className="size-4" />
        Ligar post
      </h2>

      <label className="flex flex-col gap-1 text-sm">
        <span className="text-xs font-medium">Link do post</span>
        <input
          value={pasted}
          maxLength={400}
          onChange={(e) => onPaste(e.target.value)}
          placeholder="Cole o link do Reel ou do post"
          data-testid="post-link"
          className="h-10 rounded-(--radius-control) border border-border bg-bg px-2 text-sm"
        />
      </label>

      <fieldset className="flex flex-col gap-1 text-sm">
        <legend className="text-xs font-medium">Onde está o post</legend>
        <div className="flex gap-2">
          {SOCIAL_PLATFORMS.map((p) => (
            <label
              key={p}
              className="flex items-center gap-2 rounded-(--radius-control) border border-border px-3 py-2"
            >
              <input
                type="radio"
                name={`${ids}-platform`}
                value={p}
                checked={platform === p}
                onChange={() => setPlatform(p)}
              />
              {PLATFORM_LABEL[p]}
            </label>
          ))}
        </div>
      </fieldset>

      <label className="flex flex-col gap-1 text-sm">
        <span className="text-xs font-medium">Id do post</span>
        <input
          value={postId}
          inputMode="numeric"
          maxLength={81}
          onChange={(e) => setPostId(e.target.value)}
          placeholder="Só números"
          data-testid="post-id"
          aria-invalid={postId.trim() !== '' && !idOk}
          className="h-10 rounded-(--radius-control) border border-border bg-bg px-2 text-sm"
        />
        {byCode ? (
          <span className="text-xs text-dim" data-testid="post-code-hint">
            Reel {parsed.shortcode}: o Alfred acha o id quando você aprovar. Não precisa colar.
          </span>
        ) : needsId ? (
          <span className="text-xs text-dim" data-testid="post-id-hint">
            Este link não traz o id. Cole o id do post (só números).
          </span>
        ) : postId.trim() !== '' && !idOk ? (
          <span className="text-xs text-attention">O id tem só números.</span>
        ) : null}
      </label>

      <div className="flex flex-col gap-1 text-sm">
        <span className="text-xs font-medium" id={`${ids}-product`}>
          Produto
        </span>
        {product ? (
          <p className="flex flex-wrap items-center gap-2" data-testid="product-picked">
            <span className="font-medium break-words">{product.title}</span>
            <Button variant="ghost" size="sm" onClick={() => setProduct(null)}>
              Trocar
            </Button>
          </p>
        ) : (
          <>
            <input
              value={search}
              maxLength={100}
              aria-labelledby={`${ids}-product`}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Busque pelo nome"
              data-testid="product-search"
              className="h-10 rounded-(--radius-control) border border-border bg-bg px-2 text-sm"
            />
            {search.trim().length >= 2 ? (
              products.isPending || query !== search ? (
                <Skeleton className="h-8 w-full" />
              ) : products.isError ? (
                <p role="alert" className="text-sm text-attention">
                  {errorMessage(products.error)}
                </p>
              ) : products.data.length === 0 ? (
                <p className="text-xs text-dim" data-testid="product-none">
                  Nenhum produto ativo na loja com esse nome.
                </p>
              ) : (
                <ul className="flex flex-col gap-1" aria-label="Produtos ativos">
                  {products.data.map((p) => (
                    <li key={p.id}>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="w-full justify-start text-left"
                        data-testid={`pick-${p.id}`}
                        onClick={() => setProduct(p)}
                      >
                        {p.title}
                      </Button>
                    </li>
                  ))}
                </ul>
              )
            ) : null}
          </>
        )}
      </div>

      <label className="flex flex-col gap-1 text-sm">
        <span className="text-xs font-medium">Código no calendário (opcional)</span>
        <input
          value={utm}
          maxLength={60}
          onChange={(e) => setUtm(e.target.value)}
          placeholder="Ex.: browfy_001"
          data-testid="utm-content"
          aria-invalid={!utmOk}
          className="h-10 rounded-(--radius-control) border border-border bg-bg px-2 text-sm"
        />
        {!utmOk ? (
          <span className="text-xs text-attention">
            Só letras minúsculas, números e _ (ex.: browfy_001).
          </span>
        ) : null}
      </label>

      <div>
        <Button
          variant="primary"
          size="sm"
          disabled={stale || link.isPending || !ready}
          data-testid="link-submit"
          onClick={submit}
        >
          <Link2 aria-hidden className="size-4" />
          Ligar post
        </Button>
      </div>
      {link.isError ? (
        <p role="alert" className="text-sm text-attention" data-testid="link-error">
          {errorMessage(link.error)}
        </p>
      ) : null}
      {sent ? (
        <p role="status" className="text-sm text-dim" data-testid="link-sent">
          Cartão aberto.{' '}
          <Link href="/decisions" className="underline">
            Aprove em Decisões
          </Link>{' '}
          para as DMs começarem.
        </p>
      ) : null}
    </section>
  );
}

/** O valor depois de `ms` sem mudar: a busca do produto não vai à API a cada letra. */
function useDebounced(value: string, ms: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}
