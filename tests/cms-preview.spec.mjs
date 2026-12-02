import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';

const url = process.env.CMS_PREVIEW_URL || '';
const email = process.env.CMS_PREVIEW_ADMIN_EMAIL || '';
const password = process.env.CMS_PREVIEW_ADMIN_PASSWORD || '';
const publishReady = process.env.CMS_PREVIEW_PUBLISH_READY === 'true';
const fixture = resolve('assets/cases/iforest-green-cross.png');

function previewOnly() {
  test.skip(!url, '추가 설정 필요: CMS_PREVIEW_URL이 없습니다.');
  if (['iforestah.com', 'www.iforestah.com'].includes(new URL(url).hostname)) throw new Error('운영 도메인 차단: Preview 테스트는 iforestah.com에서 실행할 수 없습니다.');
}
async function login(page) {
  previewOnly();
  test.skip(!email || !password, '추가 설정 필요: Preview 관리자 계정 정보가 없습니다.');
  await page.goto('/admin.html');
  const mode = await page.evaluate(() => window.IFOREST_PREVIEW_CMS_CONFIG?.mode);
  test.skip(mode !== 'supabase', `추가 설정 필요: Preview CMS mode=${mode || 'unknown'}`);
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
  await expect(page.locator('[data-preview-dashboard]')).toBeVisible();
}

test('관리자 CRUD, 자동 임시저장, 이미지 업로드', async ({ page }) => {
  await login(page);
  const title = `Playwright ${Date.now()}`;
  await page.locator('[data-preview-new]').first().click();
  await page.locator('input[name="title"]').fill(title);
  await page.locator('[data-preview-rich-editor] .rich-editor-content').fill('자동 검수 본문');
  await expect(page.locator('[data-preview-draft-status]')).toContainText('임시 저장');
  await page.reload();
  await page.locator('[data-preview-new]').first().click();
  await expect(page.locator('input[name="title"]')).toHaveValue(title);
  await page.locator('input[name="imageAlt"]').fill('자동 검수 이미지');
  await page.locator('[data-preview-image-input]').setInputFiles(fixture);
  await page.locator('button[type="submit"]').click();
  await expect(page.locator('[data-preview-list-items]')).toContainText(title);
  const testCard = page.locator('.admin-case-item', { hasText: title });
  await expect(testCard).toBeVisible();
  await testCard.locator('[data-preview-edit]').click();
  page.once('dialog', dialog => dialog.accept());
  await page.locator('[data-preview-delete]').click();
  await expect(page.locator('[data-preview-list-items]')).not.toContainText(title);
});

test('PC와 모바일 공개 화면은 가로 넘침이 없다', async ({ page }, info) => {
  previewOnly();
  await page.goto('/');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(info.project.use.viewport.width + 1);
});

test('발행, SEO, Sitemap은 실제 Preview 배포 완료 뒤 검수한다', async ({ page }) => {
  previewOnly();
  test.skip(!publishReady, '추가 설정 필요: Deploy Hook 및 배포 완료 상태 연동이 준비되지 않았습니다.');
  await page.goto('/sitemap.xml');
  await expect(page.locator('body')).toContainText('health-info');
});
