import { LabelProfilesService } from './label-profiles.service';

describe('LabelProfilesService', () => {
  const USER = '11111111-1111-1111-1111-111111111111';
  const OTHER = '22222222-2222-2222-2222-222222222222';
  const LABEL = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

  function harness() {
    const label = { id: LABEL, user_id: USER, template_key: 'learning' };
    const profile = { label_id: LABEL, template_key: 'learning', schema_version: 1, preferences: {}, updated_at: new Date() };
    const tx = {
      labels: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue(label), update: jest.fn().mockResolvedValue(label) },
      label_profiles: { upsert: jest.fn().mockResolvedValue(profile) },
      label_profile_consents: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'cccccccc-cccc-cccc-cccc-cccccccccccc', ...data, revoked_at: null })),
        update: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'cccccccc-cccc-cccc-cccc-cccccccccccc', ...data })),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      label_profile_consent_events: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: jest.fn(async (fn: (value: typeof tx) => unknown) => fn(tx)),
      labels: { findFirst: jest.fn().mockResolvedValue(label) },
      label_profiles: {
        findUnique: jest.fn().mockResolvedValue(profile),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      label_profile_consents: { findMany: jest.fn().mockResolvedValue([]) },
    };
    return { service: new LabelProfilesService(prisma as never), prisma, tx };
  }

  it('exposes only the four supported templates', () => {
    const { service } = harness();
    expect(service.listTemplates().map((item) => item.key)).toEqual(['learning', 'healthcare', 'exercise', 'food']);
  });

  it('creates a user-owned label and profile on first use', async () => {
    const { service, tx } = harness();
    await service.instantiate(USER, 'learning');
    expect(tx.labels.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ user_id: USER, template_key: 'learning', name: 'یادگیری' }),
    }));
    expect(tx.label_profiles.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { label_id: LABEL },
      create: expect.objectContaining({ template_key: 'learning', preferences: {} }),
    }));
  });

  it('adopts the pre-existing seeded learning label without overwriting its custom fields', async () => {
    const { service, tx } = harness();
    tx.labels.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: LABEL, name: 'یادگیری', color: '#123456', description: 'custom text', template_key: null });
    await service.instantiate(USER, 'learning');
    expect(tx.labels.update).toHaveBeenCalledWith({
      where: { id: LABEL },
      data: { template_key: 'learning' },
    });
    expect(tx.labels.create).not.toHaveBeenCalled();
  });

  it('reuses an existing template label without overwriting user edits', async () => {
    const { service, tx } = harness();
    tx.labels.findFirst.mockResolvedValue({ id: LABEL, name: 'نام ویرایش‌شده', template_key: 'learning' });
    await service.instantiate(USER, 'learning');
    expect(tx.labels.create).not.toHaveBeenCalled();
    expect(tx.label_profiles.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: {} }));
  });

  it('does not disclose another user label profile', async () => {
    const { service, prisma } = harness();
    prisma.labels.findFirst.mockResolvedValue(null);
    await expect(service.getProfile(OTHER, LABEL)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(prisma.label_profiles.findUnique).not.toHaveBeenCalled();
  });

  it('rejects unknown fields so sensitive data cannot enter the non-sensitive profile', async () => {
    const { service } = harness();
    await expect(service.updateProfile(USER, LABEL, { diagnosis: 'example' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('reports automatically closed expired grants as EXPIRED, not REVOKED', async () => {
    const { service, prisma } = harness();
    const expiredAt = new Date(Date.now() - 60_000);
    prisma.label_profile_consents.findMany.mockResolvedValue([
      {
        id: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
        purpose: 'assistant_personalization',
        scopes: ['education_context'],
        consent_version: 1,
        granted_at: new Date(expiredAt.getTime() - 30 * 24 * 60 * 60 * 1000),
        expires_at: expiredAt,
        revoked_at: new Date(),
        events: [{ event_type: 'EXPIRED' }],
      },
      {
        id: 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
        purpose: 'planning',
        scopes: ['study_planning'],
        consent_version: 1,
        granted_at: new Date(expiredAt.getTime() - 30 * 24 * 60 * 60 * 1000),
        expires_at: expiredAt,
        revoked_at: null,
        events: [{ event_type: 'EXPIRED' }],
      },
      {
        id: 'ffffffff-ffff-ffff-ffff-ffffffffffff',
        purpose: 'assistant_personalization',
        scopes: ['learning_preferences'],
        consent_version: 1,
        granted_at: new Date(),
        expires_at: new Date(Date.now() + 60_000),
        revoked_at: new Date(),
        events: [{ event_type: 'REVOKED' }],
      },
      {
        id: 'abababab-abab-abab-abab-abababababab',
        purpose: 'planning',
        scopes: ['study_planning'],
        consent_version: 1,
        granted_at: new Date(expiredAt.getTime() - 30 * 24 * 60 * 60 * 1000),
        expires_at: expiredAt,
        revoked_at: new Date(),
        events: [{ event_type: 'REVOKED' }],
      },
    ]);
    const result = await service.listConsents(USER, LABEL);
    expect(result.map((item) => item.status)).toEqual(['EXPIRED', 'EXPIRED', 'REVOKED', 'REVOKED']);
  });

  it('revokes consent with a conditional single-writer transition', async () => {
    const { service, tx } = harness();
    tx.label_profile_consents.findFirst.mockResolvedValue({
      id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
      purpose: 'assistant_personalization',
      scopes: ['education_context'],
      consent_version: 1,
      granted_at: new Date(Date.now() - 60_000),
      expires_at: new Date(Date.now() + 60_000),
      revoked_at: null,
    });
    const result = await service.revokeConsent(USER, LABEL, 'cccccccc-cccc-cccc-cccc-cccccccccccc');
    expect(tx.label_profile_consents.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'cccccccc-cccc-cccc-cccc-cccccccccccc', user_id: USER, label_id: LABEL, revoked_at: null },
    }));
    expect(tx.label_profile_consent_events.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ event_type: 'REVOKED', actor_type: 'USER' }),
    }));
    expect(result.status).toBe('REVOKED');
  });

  it('does not append a second revocation event when another request wins the race', async () => {
    const { service, tx } = harness();
    tx.label_profile_consents.findFirst.mockResolvedValue({
      id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
      purpose: 'assistant_personalization',
      scopes: ['education_context'],
      consent_version: 1,
      granted_at: new Date(Date.now() - 60_000),
      expires_at: new Date(Date.now() + 60_000),
      revoked_at: null,
    });
    tx.label_profile_consents.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.revokeConsent(USER, LABEL, 'cccccccc-cccc-cccc-cccc-cccccccccccc'))
      .rejects.toMatchObject({ status: 409, code: 'CONFLICT_STATUS' });
    expect(tx.label_profile_consent_events.create).not.toHaveBeenCalled();
  });

  it('grants explicit consent only for scopes supported by the label template', async () => {
    const { service, prisma } = harness();
    const result = await service.grantConsent(USER, LABEL, {
      purpose: 'assistant_personalization',
      scopes: ['education_context', 'learning_preferences'],
      expires_in_days: 30,
    });
    expect(result.status).toBe('ACTIVE');
    expect(prisma.$transaction).toHaveBeenCalled();
  });

  it('rejects duplicate consent scopes', async () => {
    const { service } = harness();
    await expect(service.grantConsent(USER, LABEL, {
      purpose: 'assistant_personalization',
      scopes: ['education_context', 'education_context'],
    })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('rejects scopes that do not belong to the selected template', async () => {
    const { service } = harness();
    await expect(service.grantConsent(USER, LABEL, {
      purpose: 'assistant_personalization',
      scopes: ['medication_management'],
    })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('rejects consent purposes that are not available for the selected template', async () => {
    const { service } = harness();
    await expect(service.grantConsent(USER, LABEL, {
      purpose: 'reminders',
      scopes: ['education_context'],
    })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('does not silently replace an existing active consent', async () => {
    const { service, tx } = harness();
    tx.label_profile_consents.findFirst.mockResolvedValue({
      id: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
      expires_at: null,
    });
    await expect(service.grantConsent(USER, LABEL, {
      purpose: 'assistant_personalization',
      scopes: ['education_context'],
    })).rejects.toMatchObject({ status: 409 });
  });

  it('does not allow another account to grant consent to a label', async () => {
    const { service, prisma } = harness();
    prisma.labels.findFirst.mockResolvedValue(null);
    await expect(service.grantConsent(OTHER, LABEL, {
      purpose: 'assistant_personalization',
      scopes: ['education_context'],
    })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('closes an expired grant before creating a replacement', async () => {
    const { service, tx } = harness();
    tx.label_profile_consents.findFirst.mockResolvedValue({
      id: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
      expires_at: new Date(Date.now() - 60_000),
      scopes: ['education_context'],
    });
    await service.grantConsent(USER, LABEL, {
      purpose: 'assistant_personalization',
      scopes: ['learning_preferences'],
    });
    expect(tx.label_profile_consents.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'dddddddd-dddd-dddd-dddd-dddddddddddd' },
      data: expect.objectContaining({ revoked_at: expect.any(Date) }),
    }));
    expect(tx.label_profile_consent_events.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ event_type: 'EXPIRED', actor_type: 'SYSTEM' }),
    }));
  });

  it('revokes consent and appends a revocation event', async () => {
    const { service, tx } = harness();
    tx.label_profile_consents.findFirst.mockResolvedValue({
      id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
      purpose: 'assistant_personalization',
      scopes: ['education_context'],
      consent_version: 1,
      granted_at: new Date(),
      expires_at: null,
      revoked_at: null,
    });
    const result = await service.revokeConsent(USER, LABEL, 'cccccccc-cccc-cccc-cccc-cccccccccccc');
    expect(result.status).toBe('REVOKED');
    expect(tx.label_profile_consent_events.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ event_type: 'REVOKED', actor_type: 'USER' }),
    }));
  });

  it('merges partial preferences and validates against the template schema', async () => {
    const { service, prisma } = harness();
    await service.updateProfile(USER, LABEL, { education_level: 'university', languages: ['fa', 'en'] });
    expect(prisma.label_profiles.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        label_id: LABEL,
        template_key: 'learning',
        preferences: { equals: {} },
      }),
      data: expect.objectContaining({ preferences: { education_level: 'university', languages: ['fa', 'en'] } }),
    }));
  });

  it('rejects a stale partial update instead of overwriting a concurrent profile edit', async () => {
    const { service, prisma } = harness();
    prisma.label_profiles.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.updateProfile(USER, LABEL, { field: 'physics' }))
      .rejects.toMatchObject({ status: 409, code: 'CONFLICT_STATUS' });
    expect(prisma.label_profiles.findUnique).toHaveBeenCalledTimes(1);
  });

  it('clears an optional preference when the client explicitly sends null', async () => {
    const { service, prisma } = harness();
    prisma.label_profiles.findUnique.mockResolvedValue({
      label_id: LABEL, template_key: 'learning', schema_version: 1,
      preferences: { education_level: 'university', field: 'physics' },
    });
    await service.updateProfile(USER, LABEL, { field: null });
    expect(prisma.label_profiles.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ preferences: { equals: { education_level: 'university', field: 'physics' } } }),
      data: expect.objectContaining({ preferences: { education_level: 'university' } }),
    }));
  });
});
