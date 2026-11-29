"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.executeRestoreTransaction = exports.deleteRestoreTask = exports.rollbackRestoreTask = exports.failRestoreTask = exports.createPendingRestoreTask = exports.cancelRestoreTask = exports.listRestoreTasks = exports.readRestoreTask = exports.hasInterruptedRestore = void 0;
const restoreTasks_1 = require("../backup/restoreTasks");
({ hasInterruptedRestore: exports.hasInterruptedRestore, readRestoreTask: exports.readRestoreTask, listRestoreTasks: exports.listRestoreTasks, cancelRestoreTask: exports.cancelRestoreTask, createPendingRestoreTask: exports.createPendingRestoreTask, failRestoreTask: exports.failRestoreTask, rollbackRestoreTask: exports.rollbackRestoreTask, deleteRestoreTask: exports.deleteRestoreTask, executeRestoreTransaction: exports.executeRestoreTransaction } = (0, restoreTasks_1.createRestoreTaskManager)('openlist-restore-tasks'));
