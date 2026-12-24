const express = require('express');
const asyncHandler = require('../asyncHandler');
const repo = require('../worksRepo');

// Сколько открытых заказов, вакансий и услуг в каждом виде работ (worksRepo.js). Сам список работ у сайта свой
// (frontend/src/serviceWorks.js), отсюда — только числа.
const router = express.Router();

router.get(
  '/:kind',
  asyncHandler(async (req, res) => {
    if (!repo.KINDS.includes(req.params.kind)) return res.status(404).json({ error: 'Такого раздела нет' });
    res.json({ counts: await repo.counts(req.params.kind) });
  })
);

module.exports = router;
