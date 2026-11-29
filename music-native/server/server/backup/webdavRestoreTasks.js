"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.executeRestoreTransaction = exports.deleteRestoreTask = exports.rollbackRestoreTask = exports.listRestoreTasks = exports.hasInterruptedRestore = void 0;
const restoreTasks_1 = require("./restoreTasks");
({ hasInterruptedRestore: exports.hasInterruptedRestore, listRestoreTasks: exports.listRestoreTasks, rollbackRestoreTask: exports.rollbackRestoreTask, deleteRestoreTask: exports.deleteRestoreTask, executeRestoreTransaction: exports.executeRestoreTransaction } = (0, restoreTasks_1.createRestoreTaskManager)('webdav-restore-tasks'));
