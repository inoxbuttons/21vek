import { expect, test, type Page } from '@playwright/test';

const password = process.env.SEED_PASSWORD ?? 'clinic-demo';

async function enter(page: Page, login: string): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Логин').fill(login);
  await page.getByLabel('Пароль').fill(password);
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page.getByRole('button', { name: 'Выйти' })).toBeVisible();
}

/** Полный путь E01: приём при отказе очереди, доставка после восстановления, повтор события. */
test('заявка принята при недоступной очереди и доставлена после восстановления', async ({
  browser,
}) => {
  const admin = await (await browser.newContext()).newPage();
  const dispatcher = await (await browser.newContext()).newPage();
  await enter(admin, 'admin-mhc');
  await enter(dispatcher, 'dispatcher');
  // Метка нужна, чтобы второй прогон за сутки не нашёл заявку первого.
  const text = `Не печатает принтер регистратуры, автотест ${Date.now()}`;
  const queue = dispatcher.getByLabel('Состояние очереди службы');

  try {
    await queue.selectOption('unavailable');
    await expect(queue).toBeEnabled();

    await admin.getByLabel('Что случилось и где').fill(text);
    await admin.getByRole('button', { name: 'Отправить заявку' }).click();
    const status = admin.getByRole('status');
    await expect(status).toContainText('Заявка зарегистрирована №');
    const number = /№\s*(\d+)/.exec(await status.innerText())![1]!;

    await admin.getByRole('button', { name: 'Открыть заявку' }).click();
    const card = admin.getByRole('region', { name: 'Карточка заявки' });
    // Имитатор передаёт заявку диспетчеру, модель обычно решает сама. Проходим оба пути.
    await expect(card).toContainText(/Ждёт диспетчера|Ожидает очередь/, { timeout: 70_000 });
    if ((await card.innerText()).includes('Ждёт диспетчера')) {
      await dispatcher.getByRole('button', { name: new RegExp(`№ ${number},`) }).click();
      await dispatcher.getByRole('button', { name: 'Подтвердить маршрут' }).click();
    }
    await expect(card).toContainText('Ожидает очередь');
    await expect(card).toContainText('Попытки доставки');
    await expect(card).not.toContainText('Доставлена');
  } finally {
    await queue.selectOption('ok');
  }

  const card = admin.getByRole('region', { name: 'Карточка заявки' });
  await expect(card).toContainText('Доставлена', { timeout: 65_000 });
  await admin.getByLabel('Что случилось и где').fill(text);
  await admin.getByRole('button', { name: 'Отправить заявку' }).click();
  await expect(admin.getByRole('status')).toContainText('Ранее принятая заявка №');
});
