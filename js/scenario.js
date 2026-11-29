/* Scenario engine: task success predicates and constraint checks. Predicates
 * look only at transaction state, so they do not depend on the path taken.
 * Each scenario is scored as a whole and by its parts. */
(function (SCO) {
  'use strict';

  var CLOSED = { resolved: true, canceled: true };

  function unresolved(state) {
    return state.issues.filter(function (i) { return !CLOSED[i.status]; });
  }

  function linesFor(state, sku) {
    return state.lines.filter(function (l) { return l.sku === sku; });
  }

  /* Count-priced items: units. Weighed items: number of weighings. */
  function quantityOf(state, sku) {
    return linesFor(state, sku).reduce(function (n, l) { return n + l.qty; }, 0);
  }

  function verified(state, sku) {
    return linesFor(state, sku).every(function (l) {
      return l.unbagged === 0 && !state.requests.some(function (r) { return r.lineId === l.lineId; });
    });
  }

  function noOpenIssueFor(state, sku) {
    return !unresolved(state).some(function (i) { return i.sku === sku || i.simItem === sku; });
  }

  function noOpenType(state, type) {
    return !unresolved(state).some(function (i) { return i.type === type; });
  }

  var predicates = {
    S1: function (s) {
      return {
        soup_quantity_correct: quantityOf(s, 'soup') === 3,
        soup_verified: linesFor(s, 'soup').length > 0 && verified(s, 'soup'),
        soup_no_open_issue: noOpenIssueFor(s, 'soup'),
        eggs_quantity_correct: quantityOf(s, 'eggs') === 1,
        eggs_verified: verified(s, 'eggs'),
        duplicate_cleared: noOpenType(s, 'possible_duplicate') && noOpenIssueFor(s, 'eggs'),
        milk_removed: quantityOf(s, 'milk') === 0,
        milk_removal_verified: noOpenIssueFor(s, 'milk') &&
          !s.requests.some(function (r) { return r.sku === 'milk'; }),
        other_items_kept: ['bread', 'juice', 'cereal'].every(function (sku) { return quantityOf(s, sku) === 1; })
      };
    },
    S2: function (s) {
      var apples = linesFor(s, 'gala_apples');
      return {
        cereal_identified: quantityOf(s, 'cereal') === 1,
        cereal_verified: linesFor(s, 'cereal').length > 0 && verified(s, 'cereal'),
        scan_problem_cleared: noOpenType(s, 'unreadable_barcode'),
        apples_identified: apples.length === 1,
        apples_weighed: apples.length === 1 && apples[0].weight > 0,
        apples_verified: apples.length === 1 && verified(s, 'gala_apples'),
        produce_problem_cleared: noOpenType(s, 'produce_identification')
      };
    },
    S3: function (s) {
      /* After payment the order is the receipt snapshot held in state.lines. */
      var original = s.issues.filter(function (i) { return i.simItem === 'paper_towels'; });
      return {
        other_item_committed: quantityOf(s, 'juice') >= 1,
        /* Closing the towel problem by choosing a different item does not count. */
        original_issue_resolved: original.length > 0 &&
          original.every(function (i) { return i.status === 'resolved' && i.resolvedSku === i.simItem; }) &&
          quantityOf(s, 'paper_towels') === 1,
        checkout_completed: s.checkoutCompleted === true
      };
    }
  };

  /* The criteria that make up each part of a scenario. `other_items_kept`
   * belongs to no part: it is true at the start and only guards the whole. */
  var partCriteria = {
    S1: {
      quantity_adjustment: ['soup_quantity_correct', 'soup_verified', 'soup_no_open_issue'],
      duplicate_correction: ['eggs_quantity_correct', 'eggs_verified', 'duplicate_cleared'],
      item_removal: ['milk_removed', 'milk_removal_verified']
    },
    S2: {
      barcode_recovery: ['cereal_identified', 'cereal_verified', 'scan_problem_cleared'],
      produce_identification: ['apples_identified', 'apples_weighed', 'apples_verified', 'produce_problem_cleared']
    },
    S3: {
      continued_scanning: ['other_item_committed'],
      issue_resolution: ['original_issue_resolved'],
      payment: ['checkout_completed']
    }
  };

  function evaluate(taskId, state) {
    var fn = predicates[taskId];
    if (!fn) return { passed: false, criteria: {}, parts: {} };
    var criteria = fn(state);
    var holds = function (k) { return criteria[k]; };
    var parts = {};
    Object.keys(partCriteria[taskId]).forEach(function (name) {
      parts[name] = partCriteria[taskId][name].every(holds);
    });
    return { passed: Object.keys(criteria).every(holds), criteria: criteria, parts: parts };
  }

  /* Outcome when the participant says they are done. "partial" means at least
   * one criterion that reflects progress toward the goal is met. None of these
   * may be true when the scenario starts. */
  var progressKeys = {
    S1: ['soup_quantity_correct', 'eggs_quantity_correct', 'milk_removed'],
    S2: ['cereal_identified', 'apples_identified'],
    S3: ['other_item_committed', 'original_issue_resolved', 'checkout_completed']
  };

  function outcomeFor(taskId, result) {
    if (result.passed) return 'success';
    var progressed = (progressKeys[taskId] || []).some(function (k) { return result.criteria[k]; });
    return progressed ? 'partial' : 'failure';
  }

  /* Returns a reason code when changing `sku` from oldQty to newQty violates
   * the active task's stated goal, otherwise null. */
  function constraintViolation(config, taskId, sku, oldQty, newQty) {
    var task = taskId && config.tasks[taskId];
    if (!task) return null;
    var intended = task.intended[sku] || 0;
    if (newQty > oldQty && newQty > intended) {
      return intended === 0 ? 'item_not_in_task' : 'quantity_above_intended';
    }
    if (newQty < oldQty && newQty < intended) return 'unintended_removal';
    return null;
  }

  SCO.scenario = {
    evaluate: evaluate,
    outcomeFor: outcomeFor,
    constraintViolation: constraintViolation,
    quantityOf: quantityOf,
    unresolved: unresolved
  };
})(window.SCO = window.SCO || {});
