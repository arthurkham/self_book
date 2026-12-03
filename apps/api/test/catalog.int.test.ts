import type { INestApplication } from '@nestjs/common';
import {
  AdminCatalogSchema,
  ApiErrorSchema,
  PublicCatalogSchema,
  ServiceSchema,
} from '@selfbook/contracts';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createTestApp, TEST_ORIGIN } from './support/app';
import { loginCookie, TEST_ADMIN_ENV } from './support/auth';
import { migrateTestDatabase, startTestDatabase, type TestDatabase } from './support/database';

const MANICURE = {
  name: { pl: 'Manicure hybrydowy', en: 'Gel manicure' },
  description: { pl: 'Z przygotowaniem płytki.' },
  durationMin: 60,
  bufferAfterMin: 15,
  priceType: 'FIXED',
  priceMinor: 12000,
};

describe('catalog', () => {
  let db: TestDatabase;
  let pool: Pool;
  let app: INestApplication;
  let cookie: string;

  const http = () => request(app.getHttpServer());
  const send = (method: 'post' | 'put' | 'delete', path: string, body?: object) => {
    const req = http()[method](`/api${path}`).set('Origin', TEST_ORIGIN).set('Cookie', cookie);
    return body ? req.send(body) : req;
  };
  const createService = async (body: object) => {
    const res = await send('post', '/admin/services', body);
    expect(res.status).toBe(201);
    return ServiceSchema.parse(res.body);
  };
  const createCategory = async (pl: string) => {
    const res = await send('post', '/admin/service-categories', { name: { pl } });
    expect(res.status).toBe(201);
    return res.body as { id: string };
  };
  const publicCatalog = async () =>
    PublicCatalogSchema.parse((await http().get('/api/catalog/public')).body);

  beforeAll(async () => {
    db = await startTestDatabase();
    await migrateTestDatabase(db.url);
    pool = new Pool({ connectionString: db.url });
    app = await createTestApp(db.url, { env: TEST_ADMIN_ENV });
    cookie = await loginCookie(app);
  });

  beforeEach(async () => {
    await pool.query('DELETE FROM services; DELETE FROM service_categories;');
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await db?.stop();
  });

  describe('validation', () => {
    it('creates a service with defaults for optional fields', async () => {
      const s = await createService({
        ...MANICURE,
        description: undefined,
        bufferAfterMin: undefined,
      });
      expect(s).toMatchObject({
        categoryId: null,
        description: { pl: '', en: '' },
        bufferAfterMin: 0,
        isActive: true,
        archivedAt: null,
      });
    });

    it.each([
      ['missing Polish name', { name: { pl: ' ', en: 'Gel' } }, 'name.pl'],
      ['too short', { durationMin: 4 }, 'durationMin'],
      ['too long', { durationMin: 601 }, 'durationMin'],
      ['buffer too long', { bufferAfterMin: 241 }, 'bufferAfterMin'],
      ['fractional price', { priceMinor: 12.5 }, 'priceMinor'],
      ['negative price', { priceMinor: -1 }, 'priceMinor'],
      ['FIXED without price', { priceMinor: null }, 'priceMinor'],
      ['ON_REQUEST with price', { priceType: 'ON_REQUEST', priceMinor: 100 }, 'priceMinor'],
      ['unknown category', { categoryId: '00000000-0000-4000-8000-000000000000' }, 'categoryId'],
    ])('rejects %s', async (_, patch, path) => {
      const res = await send('post', '/admin/services', { ...MANICURE, ...patch });
      expect(res.status).toBe(400);
      const { error } = ApiErrorSchema.parse(res.body);
      expect(error.code).toBe('VALIDATION_ERROR');
      expect(error.fields?.map((f) => f.path)).toContain(path);
    });

    it('accepts ON_REQUEST without a price and FROM with one', async () => {
      await createService({ ...MANICURE, priceType: 'ON_REQUEST', priceMinor: null });
      await createService({ ...MANICURE, priceType: 'FROM', priceMinor: 9900 });
    });

    it('the database enforces the price rule too', async () => {
      await expect(
        pool.query(
          `INSERT INTO services (name, description, duration_min, price_type, price_minor)
           VALUES ('{"pl":"X","en":""}', '{"pl":"","en":""}', 30, 'FIXED', NULL)`,
        ),
      ).rejects.toThrow(/services_price_matches_type/);
    });
  });

  describe('archiving and visibility', () => {
    it('shows only active, non-archived services on the landing', async () => {
      const visible = await createService(MANICURE);
      const hidden = await createService({ ...MANICURE, name: { pl: 'Ukryta' }, isActive: false });
      const archived = await createService({ ...MANICURE, name: { pl: 'Archiwalna' } });
      expect((await send('post', `/admin/services/${archived.id}/archive`)).status).toBe(200);

      const ids = (await publicCatalog()).groups.flatMap((g) => g.services.map((s) => s.id));
      expect(ids).toEqual([visible.id]);

      const admin = AdminCatalogSchema.parse(
        (await http().get('/api/admin/catalog').set('Cookie', cookie)).body,
      );
      expect(admin.services.map((s) => s.id).sort()).toEqual(
        [visible.id, hidden.id, archived.id].sort(),
      );
    });

    it('public services expose no buffer or internal flags', async () => {
      await createService(MANICURE);
      const [service] = (await http().get('/api/catalog/public')).body.groups[0].services;
      expect(service).not.toHaveProperty('bufferAfterMin');
      expect(service).not.toHaveProperty('isActive');
    });

    it('unarchive restores a service at the end of the list', async () => {
      const a = await createService(MANICURE);
      const b = await createService({ ...MANICURE, name: { pl: 'B' } });
      await send('post', `/admin/services/${a.id}/archive`);
      const restored = ServiceSchema.parse(
        (await send('post', `/admin/services/${a.id}/unarchive`)).body,
      );
      expect(restored.archivedAt).toBeNull();
      const ids = (await publicCatalog()).groups[0]!.services.map((s) => s.id);
      expect(ids).toEqual([b.id, a.id]);
    });

    it('returns 404 for an unknown service and 400 for a malformed id', async () => {
      expect(
        (await send('post', '/admin/services/00000000-0000-4000-8000-000000000000/archive')).status,
      ).toBe(404);
      expect((await send('post', '/admin/services/not-a-uuid/archive')).status).toBe(400);
    });
  });

  describe('ordering', () => {
    it('groups by category in order, uncategorized last', async () => {
      const hair = await createCategory('Fryzjer');
      const nails = await createCategory('Paznokcie');
      const cut = await createService({
        ...MANICURE,
        name: { pl: 'Strzyżenie' },
        categoryId: hair.id,
      });
      const mani = await createService({ ...MANICURE, categoryId: nails.id });
      const loose = await createService({ ...MANICURE, name: { pl: 'Konsultacja' } });

      expect(
        (await send('put', '/admin/service-categories/order', { ids: [nails.id, hair.id] })).status,
      ).toBe(204);
      const groups = (await publicCatalog()).groups;
      expect(groups.map((g) => g.category?.name.pl ?? null)).toEqual([
        'Paznokcie',
        'Fryzjer',
        null,
      ]);
      expect(groups.map((g) => g.services[0]!.id)).toEqual([mani.id, cut.id, loose.id]);
    });

    it('reorders services', async () => {
      const a = await createService({ ...MANICURE, name: { pl: 'A' } });
      const b = await createService({ ...MANICURE, name: { pl: 'B' } });
      const c = await createService({ ...MANICURE, name: { pl: 'C' } });
      expect((await send('put', '/admin/services/order', { ids: [c.id, a.id, b.id] })).status).toBe(
        204,
      );
      expect((await publicCatalog()).groups[0]!.services.map((s) => s.name.pl)).toEqual([
        'C',
        'A',
        'B',
      ]);
    });

    it('rejects unknown or duplicate ids without changing anything', async () => {
      const a = await createService({ ...MANICURE, name: { pl: 'A' } });
      const b = await createService({ ...MANICURE, name: { pl: 'B' } });
      const unknown = '00000000-0000-4000-8000-000000000000';
      expect((await send('put', '/admin/services/order', { ids: [b.id, unknown] })).status).toBe(
        404,
      );
      expect((await send('put', '/admin/services/order', { ids: [b.id, b.id] })).status).toBe(400);
      expect((await publicCatalog()).groups[0]!.services.map((s) => s.id)).toEqual([a.id, b.id]);
    });
  });

  describe('deleting a category', () => {
    it('deletes an empty category right away', async () => {
      const empty = await createCategory('Pusta');
      expect((await send('delete', `/admin/service-categories/${empty.id}`)).status).toBe(204);
    });

    it('refuses a category with services until the move is confirmed', async () => {
      const nails = await createCategory('Paznokcie');
      const mani = await createService({ ...MANICURE, categoryId: nails.id });

      const refused = await send('delete', `/admin/service-categories/${nails.id}`);
      expect(refused.status).toBe(409);
      expect(ApiErrorSchema.parse(refused.body).error.code).toBe('CATEGORY_NOT_EMPTY');

      const ok = await send('delete', `/admin/service-categories/${nails.id}?moveServices=true`);
      expect(ok.status).toBe(204);
      const groups = (await publicCatalog()).groups;
      expect(groups).toEqual([
        { category: null, services: [expect.objectContaining({ id: mani.id })] },
      ]);
    });

    it('moves archived services too, without asking for them', async () => {
      const nails = await createCategory('Paznokcie');
      const old = await createService({ ...MANICURE, categoryId: nails.id });
      await send('post', `/admin/services/${old.id}/archive`);
      expect((await send('delete', `/admin/service-categories/${nails.id}`)).status).toBe(204);
      const row = await pool.query('SELECT category_id FROM services WHERE id = $1', [old.id]);
      expect(row.rows[0].category_id).toBeNull();
    });
  });

  it('requires a session for every admin route', async () => {
    const anon = request(app.getHttpServer());
    expect((await anon.get('/api/admin/catalog')).status).toBe(401);
    expect(
      (await anon.post('/api/admin/services').set('Origin', TEST_ORIGIN).send(MANICURE)).status,
    ).toBe(401);
    expect(
      (
        await anon
          .delete('/api/admin/service-categories/00000000-0000-4000-8000-000000000000')
          .set('Origin', TEST_ORIGIN)
      ).status,
    ).toBe(401);
  });
});
