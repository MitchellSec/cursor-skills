import { expect, test } from '@playwright/test';

test.describe('Cursor', () => {
  test('visão geral carrega com o agente conectado', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Visão geral' })).toBeVisible();
    await expect(page.getByText('Conectado', { exact: true })).toBeVisible();
    await expect(page.getByText('Sua biblioteca está vazia')).toBeVisible();
  });

  test('cria uma Skill, escolhe as IAs e encontra na biblioteca', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Importar Skill' }).first().click();
    await page.getByRole('tab', { name: 'Criar' }).click();
    await page.getByLabel('Nome').fill('Revisao de acessibilidade');
    await page.getByLabel('Descrição').fill('Revisa contraste, foco visível e navegação por teclado em interfaces web.');
    await page.getByLabel('Instruções (Markdown)').fill('# Revisão\n\n1. Verifique o contraste.');
    await page.getByRole('button', { name: 'Analisar' }).click();
    await expect(page.getByRole('heading', { name: 'Revisar antes de salvar' })).toBeVisible();
    await page.getByRole('button', { name: /Continuar com 1/ }).click();
    await expect(page.getByRole('heading', { name: 'Em quais inteligências artificiais deseja utilizar esta Skill?' })).toBeVisible();
    await page.getByLabel('Usar em OpenAI Codex').check();
    await page.getByRole('button', { name: 'Salvar Skill' }).click();
    await expect(page.getByRole('heading', { name: 'revisao-de-acessibilidade' })).toBeVisible();
    await page.getByRole('tab', { name: /Plataformas/ }).click();
    await expect(page.getByText('Usa o original')).toHaveCount(2);

    await page.getByRole('link', { name: 'Minhas Skills' }).first().click();
    await page.getByLabel('Buscar na biblioteca').fill('contraste');
    await expect(page.getByRole('link', { name: 'revisao-de-acessibilidade' })).toBeVisible();
  });

  test('edita, cria versão e compara', async ({ page }) => {
    await page.goto('/skills');
    await page.getByRole('link', { name: 'revisao-de-acessibilidade' }).click();
    await page.getByRole('tab', { name: /Arquivos/ }).click();
    await page.getByRole('button', { name: 'Editar' }).click();
    const editor = page.getByLabel('Conteúdo de SKILL.md');
    await editor.fill((await editor.inputValue()) + '\n2. Teste com leitor de tela.\n');
    await page.getByRole('button', { name: 'Salvar nova versão' }).click();
    await expect(page.getByText('Salvo como v2')).toBeVisible();
    await page.getByRole('tab', { name: /Versões/ }).click();
    await expect(page.getByText('+ 2. Teste com leitor de tela.')).toBeVisible();
  });

  test('busca global com Ctrl+K', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Visão geral' })).toBeVisible();
    await page.keyboard.press('Control+k');
    const input = page.getByRole('combobox');
    await input.fill('revisao');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/skills\//);
  });

  test('contas desativadas: telas de login levam ao app', async ({ page }) => {
    await page.goto('/entrar');
    await expect(page).toHaveURL('http://127.0.0.1:4399/');
    await expect(page.getByRole('heading', { name: 'Visão geral' })).toBeVisible();
    await page.goto('/configuracoes');
    await expect(page.getByRole('heading', { name: 'Conta' })).toHaveCount(0);
  });

  test('alterna o tema', async ({ page }) => {
    await page.goto('/configuracoes');
    await page.getByRole('radio', { name: 'Escuro' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.getByRole('radio', { name: 'Claro' }).click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
  });
});
