import { useState } from 'react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link2, Trash2 } from 'lucide-react';
import { errorMessage, get, post, del } from '../lib/api';
import { useToast } from './ui';

/**
 * Links between the things a user owns.
 *
 * `entity_relations` has been in the schema with a full API -- create, list, delete,
 * typed relations, ownership checks -- and no screen ever showed one. A relation nobody
 * can see is indistinguishable from a relation that does not exist.
 *
 * Both directions are queried. The API filters by `source_entity_*` and only returns
 * relations whose *source* the caller owns, so asking one way would hide half of a
 * task's links: the note that points at it would simply not appear.
 *
 * The other side is rendered by title, not by id. A UUID in a UI is a shrug.
 */

type EntityType = 'TASK' | 'NOTE' | 'EVENT' | 'CALENDAR_ENTRY';

interface Relation {
  id: string;
  relation_type: string;
  source_entity_type: string;
  source_entity_id: string;
  target_entity_type: string;
  target_entity_id: string;
}

const TITLE_PATH: Record<string, string | null> = {
  TASK: '/tasks',
  NOTE: '/notes',
  EVENT: '/events',
  CALENDAR_ENTRY: '/calendar/entries',
};

export function RelationsPanel({ entityType, entityId }: { entityType: EntityType; entityId: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [targetType, setTargetType] = useState<EntityType>('NOTE');
  const [targetId, setTargetId] = useState('');
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);

  /**
   * The candidate list comes from the same endpoints the pages themselves use, so the
   * picker can never offer something the user cannot open. Only titles are read: linking
   * a note should not require loading — or revealing — its body.
   */
  const candidates = useQuery({
    queryKey: ['relation-candidates', targetType, query],
    enabled: adding,
    staleTime: 30_000,
    queryFn: async () => {
      if (targetType === 'NOTE') {
        const rows = await get<Array<{ id: string; title: string | null; excerpt: string }>>(
          `/notes?limit=20${query ? `&query=${encodeURIComponent(query)}` : ''}`,
        );
        return rows
          .filter((row) => row.id !== entityId)
          .map((row) => ({ id: row.id, title: row.title?.trim() || row.excerpt.slice(0, 40) }));
      }
      if (targetType === 'TASK') {
        const rows = await get<Array<{ id: string; title: string; status: string }>>('/tasks?limit=50');
        return rows
          .filter((row) => row.id !== entityId && !['COMPLETED', 'CANCELED', 'ARCHIVED'].includes(row.status))
          .filter((row) => !query || row.title.includes(query))
          .slice(0, 20)
          .map((row) => ({ id: row.id, title: row.title }));
      }
      const rows = await get<Array<{ id: string; title: string; status: string }>>('/events?limit=50');
      return rows
        .filter((row) => row.id !== entityId && row.status !== 'CANCELED')
        .filter((row) => !query || row.title.includes(query))
        .slice(0, 20)
        .map((row) => ({ id: row.id, title: row.title }));
    },
  });

  const options = candidates.data ?? [];

  const outgoing = useQuery({
    queryKey: ['relations', 'out', entityType, entityId],
    queryFn: () =>
      get<Relation[]>(`/relations?source_entity_type=${entityType}&source_entity_id=${entityId}`),
  });
  const incoming = useQuery({
    queryKey: ['relations', 'in', entityType, entityId],
    queryFn: () =>
      get<Relation[]>(`/relations?target_entity_type=${entityType}&target_entity_id=${entityId}`),
  });

  const relations = [...(outgoing.data ?? []), ...(incoming.data ?? [])].filter(
    (row, index, all) => all.findIndex((other) => other.id === row.id) === index,
  );

  // The far side of each link, resolved in parallel rather than one query per row.
  const titles = useQueries({
    queries: relations.slice(0, 8).map((row) => ({
      queryKey: ['entity-title', otherSide(row, entityType, entityId).type, otherSide(row, entityType, entityId).id],
      staleTime: 60_000,
      queryFn: async () => {
        const { type, id } = otherSide(row, entityType, entityId);
        const path = TITLE_PATH[type];
        if (!path) return id.slice(0, 8);
        const entity = await get<{ title?: string | null; content?: string }>(`${path}/${id}`);
        return entity.title?.trim() || (entity.content ?? '').slice(0, 40) || id.slice(0, 8);
      },
    })),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['relations'] });
  };

  const create = useMutation({
    mutationFn: () =>
      post<Relation>('/relations', {
        relation_type: 'CUSTOM',
        source_entity_type: entityType,
        source_entity_id: entityId,
        target_entity_type: targetType,
        target_entity_id: targetId,
      }),
    onSuccess: () => {
      setTargetId('');
      setQuery('');
      setAdding(false);
      invalidate();
      notify(t('relations.added'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const remove = useMutation({
    mutationFn: (id: string) => del<{ deleted: boolean }>(`/relations/${id}`),
    onSuccess: invalidate,
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  return (
    <section data-testid="relations-panel">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold text-ink-600">
          <Link2 size={13} className="text-primary-600" aria-hidden />
          {t('relations.title')}
        </h3>
        <button type="button" className="btn-ghost px-2 py-0.5 text-[10px]" onClick={() => setAdding((v) => !v)} data-testid="relations-add-toggle">
          {adding ? t('common.cancel') : t('relations.add')}
        </button>
      </div>

      {relations.length === 0 ? (
        <p className="text-xs text-ink-400" data-testid="relations-empty">
          {t('relations.empty')}
        </p>
      ) : (
        <ul className="space-y-1">
          {relations.map((row, index) => {
            const other = otherSide(row, entityType, entityId);
            const title = index < 8 ? titles[index]?.data : undefined;
            return (
              <li key={row.id} className="flex items-center gap-2 rounded-lg bg-ink-50 px-2 py-1 text-[11px]" data-testid="relation-row">
                <span className="shrink-0 rounded bg-white px-1 text-[9px] text-ink-500">{t(`relations.type.${other.type}`, other.type)}</span>
                <span className="truncate text-ink-700" data-testid="relation-title">
                  {title ?? other.id.slice(0, 8)}
                </span>
                <button
                  type="button"
                  className="ms-auto shrink-0 text-ink-400 hover:text-red-600"
                  aria-label={t('relations.remove')}
                  data-testid="relation-remove"
                  onClick={() => remove.mutate(row.id)}
                  disabled={remove.isPending}
                >
                  <Trash2 size={12} />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {adding && (
        <div className="mt-2 space-y-1 rounded-xl border border-ink-100 p-2" data-testid="relations-form">
          <div className="flex gap-1">
            {(['TASK', 'NOTE', 'EVENT'] as EntityType[]).map((type) => (
              <button
                key={type}
                type="button"
                aria-pressed={targetType === type}
                data-testid={`relations-target-${type}`}
                onClick={() => setTargetType(type)}
                className={
                  targetType === type
                    ? 'rounded-lg bg-primary-600 px-2 py-0.5 text-[10px] text-white'
                    : 'rounded-lg bg-ink-50 px-2 py-0.5 text-[10px] text-ink-600'
                }
              >
                {t(`relations.type.${type}`, type)}
              </button>
            ))}
          </div>
          {/* A picker, not an id field: asking someone to paste a UUID is asking them
              to leave the product to use the product. */}
          <input
            className="input text-[11px]"
            placeholder={t('relations.searchPlaceholder')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            data-testid="relations-search"
          />
          {candidates.isLoading ? (
            <p className="text-[10px] text-ink-400">{t('common.loading')}</p>
          ) : options.length === 0 ? (
            <p className="text-[10px] text-ink-400" data-testid="relations-no-candidates">
              {t('relations.noCandidates')}
            </p>
          ) : (
            <ul className="max-h-32 space-y-0.5 overflow-y-auto">
              {options.map((option) => (
                <li key={option.id}>
                  <button
                    type="button"
                    aria-pressed={targetId === option.id}
                    data-testid="relations-candidate"
                    onClick={() => setTargetId(option.id)}
                    className={
                      targetId === option.id
                        ? 'w-full truncate rounded-lg bg-primary-600 px-2 py-1 text-start text-[10px] text-white'
                        : 'w-full truncate rounded-lg bg-ink-50 px-2 py-1 text-start text-[10px] text-ink-700'
                    }
                  >
                    {option.title}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            className="btn-primary w-full py-1 text-[11px]"
            disabled={!targetId || create.isPending}
            onClick={() => create.mutate()}
            data-testid="relations-submit"
          >
            {create.isPending ? t('relations.adding') : t('relations.link')}
          </button>
        </div>
      )}
    </section>
  );
}

/** The entity on the other end of a relation, relative to the one being viewed. */
function otherSide(row: Relation, entityType: EntityType, entityId: string): { type: string; id: string } {
  const sourceIsMe = row.source_entity_id === entityId && row.source_entity_type.toUpperCase() === entityType;
  return sourceIsMe
    ? { type: row.target_entity_type.toUpperCase(), id: row.target_entity_id }
    : { type: row.source_entity_type.toUpperCase(), id: row.source_entity_id };
}
