import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type APIRequestContext } from '@playwright/test';

/* Skill Map com Skills reais criadas pela própria API (pasta de dados temporária do E2E). */
const token = () => fs.readFileSync(path.join(os.tmpdir(), 'cursor-e2e', 'agent-token'), 'utf8').trim();

async function createSkill(request: APIRequestContext, name: string, description: string, body: string, category: string) {
  const headers = { Authorization: `Bearer ${token()}` };
  const prev = await (await request.post('/api/import/preview', { headers, data: { type: 'manual', name, description, body } })).json();
  const [skill] = await (await request.post('/api/import/commit', { headers, data: { stagingId: prev.stagingId, roots: [''], platformIds: ['claude-code'] } })).json();
  await request.patch(`/api/skills/${skill.id}`, { headers, data: { category } });
  return skill as { id: string; name: string };
}

test.describe.serial('Skill Map', () => {
  test.beforeAll(async ({ request }) => {
    await createSkill(request, 'Mapa UI', 'Interfaces frontend acessíveis', '# UI\nCombine com mapa-api-segura.', 'Frontend');
    await createSkill(request, 'Mapa API Segura', 'API REST com autenticação', '# API', 'Backend');
  });

  test('mostra o centro, as categorias e as Skills reais', async ({ page }) => {
    await page.goto('/mapa');
    await expect(page.getByLabel('Mapa de Skills')).toBeVisible();
    await expect(page.locator('.react-flow__node-center')).toBeVisible();
    await expect(page.locator('.react-flow__node-category', { hasText: 'Backend' })).toBeVisible();
    await expect(page.locator('.react-flow__node-skill', { hasText: 'mapa-ui' })).toBeVisible();
    await expect(page.locator('.react-flow__minimap')).toBeVisible();
  });

  test('seleção sincronizada entre mapa, lista e pacote; filtros não apagam a seleção', async ({ page }) => {
    await page.goto('/mapa');
    await page.locator('.react-flow__node-skill', { hasText: 'mapa-ui' }).click();
    await expect(page.getByLabel('Selecionar mapa-ui', { exact: true })).toBeChecked();
    await page.getByLabel('Selecionar mapa-api-segura', { exact: true }).check();
    await expect(page.getByRole('complementary', { name: 'Pacote de Skills' }).getByText('2 Skills')).toBeVisible();
    await page.getByLabel('Buscar Skill').fill('nada-com-isso');
    await expect(page.getByText('Suas seleções continuam guardadas')).toBeVisible();
    await page.getByLabel('Buscar Skill').fill('');
    await expect(page.getByLabel('Selecionar mapa-ui', { exact: true })).toBeChecked();
    await page.getByRole('button', { name: 'Limpar' }).click();
    await expect(page.getByLabel('Selecionar mapa-ui', { exact: true })).not.toBeChecked();
  });

  test('categoria: seleciona todas e recolhe', async ({ page }) => {
    await page.goto('/mapa');
    await page.locator('.react-flow__node-category', { hasText: 'Backend' }).click();
    const pop = page.getByRole('dialog', { name: 'Categoria Backend' });
    await pop.getByRole('button', { name: /Selecionar todas/ }).click();
    await expect(page.getByLabel('Selecionar mapa-api-segura', { exact: true })).toBeChecked();
    await pop.getByRole('button', { name: 'Recolher' }).click();
    await expect(page.locator('.react-flow__node-skill', { hasText: 'mapa-api-segura' })).toHaveCount(0);
    await pop.getByRole('button', { name: 'Expandir' }).click();
    await expect(page.locator('.react-flow__node-skill', { hasText: 'mapa-api-segura' })).toHaveCount(1);
  });

  test('gera o Markdown consolidado e o ZIP', async ({ page }) => {
    await page.goto('/mapa');
    await page.getByLabel('Selecionar mapa-ui', { exact: true }).check();
    await page.getByLabel('Selecionar mapa-api-segura', { exact: true }).check();
    await page.getByLabel('Nome do pacote').fill('Full Stack');
    await page.getByRole('radio', { name: /Markdown único/ }).click();
    const [md] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Baixar pacote (.md)' }).click()]);
    expect(md.suggestedFilename()).toBe('cursor-full-stack-skills.md');
    const text = fs.readFileSync(await md.path(), 'utf8');
    expect(text).toContain('## Skill: mapa-ui');
    expect(text).toContain('## Skill: mapa-api-segura');
    await page.getByRole('radio', { name: /Pacote completo/ }).click();
    await page.getByLabel('IA de destino').selectOption('codex');
    const [zip] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Baixar pacote (.zip)' }).click()]);
    expect(zip.suggestedFilename()).toBe('cursor-full-stack-codex.zip');
    expect(fs.statSync(await zip.path()).size).toBeGreaterThan(500);
  });

  test('coleções: salvar, reabrir e destacar no mapa', async ({ page }) => {
    await page.goto('/mapa');
    await page.getByLabel('Selecionar mapa-ui', { exact: true }).check();
    await page.getByRole('button', { name: 'Salvar como coleção' }).click();
    await page.getByLabel('Nome', { exact: true }).fill('Frontend Pack');
    await page.getByRole('button', { name: 'Criar coleção' }).click();
    await expect(page.getByText('Coleção aberta: Frontend Pack')).toBeVisible();
    await page.reload();
    await page.getByRole('tab', { name: /Coleções/ }).click();
    await page.getByRole('button', { name: /Frontend Pack/ }).first().click();
    await page.getByRole('tab', { name: 'Skills' }).click();
    await expect(page.getByLabel('Selecionar mapa-ui', { exact: true })).toBeChecked();
    await expect(page.getByLabel('Selecionar mapa-api-segura', { exact: true })).not.toBeChecked();
  });

  test('painéis recolhíveis e tema escuro', async ({ page }) => {
    await page.goto('/mapa');
    await page.getByRole('button', { name: 'Recolher barra de seleção' }).click();
    await expect(page.getByRole('button', { name: 'Abrir barra de seleção' })).toBeVisible();
    await page.getByRole('button', { name: 'Recolher painel do pacote' }).click();
    await expect(page.getByRole('button', { name: 'Abrir painel do pacote' })).toBeVisible();
    await page.evaluate(() => {
      localStorage.setItem('cursor-theme', 'dark');
    });
    await page.reload();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await expect(page.locator('.react-flow__node-center')).toBeVisible();
  });
});
