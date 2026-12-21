// «Вакансии дня» — см. dayFeed.js.
const express = require('express');
const asyncHandler = require('../asyncHandler');
const { current } = require('../dayFeed');

const router = express.Router();

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json(await current());
  })
);

module.exports = router;
