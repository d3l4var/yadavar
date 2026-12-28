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
    };
    const prisma = {
      $transaction: jest.fn(async (fn: (value: typeof tx) => unknown) => fn(tx)),
      labels: { findFirst: jest.fn().mockResolvedValue(label) },
      label_profiles: {
        findUnique: jest.fn().mockResolvedValue(profile),
        update: jest.fn().mockImplementation(async ({ data }: any) => ({ ...profile, ...data })),
      },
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

  it('merges partial preferences and validates against the template schema', async () => {
    const { service, prisma } = harness();
    await service.updateProfile(USER, LABEL, { education_level: 'university', languages: ['fa', 'en'] });
    expect(prisma.label_profiles.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ preferences: { education_level: 'university', languages: ['fa', 'en'] } }),
    }));
  });
});
