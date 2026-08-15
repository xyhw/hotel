import { Router } from 'express';
import { getPublicUiThemeConfig } from '../services/uiThemeConfig.mjs';

const router = Router();

router.get('/theme', async (_req, res, next) => {
  try {
    res.json(await getPublicUiThemeConfig());
  } catch (err) {
    next(err);
  }
});

export default router;
