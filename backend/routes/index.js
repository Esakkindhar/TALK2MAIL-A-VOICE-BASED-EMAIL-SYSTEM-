const express = require('express');
const { asyncHandler: h } = require('../utils/http');
const { requireAuth } = require('../middleware/auth');
const { authLimiter, nlpLimiter, sendLimiter } = require('../middleware/rateLimiters');
const { attachmentUpload, avatarUpload } = require('../middleware/upload');

const auth = require('../controllers/authController');
const emails = require('../controllers/emailController');
const nlp = require('../controllers/nlpController');
const contacts = require('../controllers/contactController');
const profile = require('../controllers/profileController');
const settings = require('../controllers/settingsController');
const notifications = require('../controllers/notificationController');
const accounts = require('../controllers/accountController');
const health = require('../controllers/healthController');

const router = express.Router();
const attach = attachmentUpload.array('attachments');

// Health
router.get('/health', h(health.health));
router.get('/health/smtp', requireAuth, h(health.smtpHealth));

// Authentication
router.post('/auth/register', authLimiter, h(auth.register));
router.post('/auth/login', authLimiter, h(auth.login));
router.post('/auth/logout', requireAuth, h(auth.logout));
router.get('/auth/me', requireAuth, h(auth.me));
router.post('/auth/verify-email', authLimiter, h(auth.verifyEmail));
router.post('/auth/resend-verification', requireAuth, authLimiter, h(auth.resendVerification));
router.post('/auth/change-password', requireAuth, authLimiter, h(auth.changePassword));

// Emails (all private — scoped to req.user.id inside the models)
router.get('/emails', requireAuth, h(emails.list));
router.get('/emails/stats', requireAuth, h(emails.stats));
router.post('/emails/sync', requireAuth, h(emails.sync));
router.post('/emails/send', requireAuth, sendLimiter, attach, h(emails.send));
router.post('/emails/draft', requireAuth, attach, h(emails.saveDraft));
router.delete('/emails/trash', requireAuth, h(emails.emptyTrash));
router.get('/emails/:id', requireAuth, h(emails.getOne));
router.put('/emails/:id', requireAuth, h(emails.update));
router.delete('/emails/:id', requireAuth, h(emails.remove));
router.get('/emails/:id/compose-template', requireAuth, h(emails.composeTemplate));
router.post('/emails/:id/reply', requireAuth, sendLimiter, attach, h(emails.reply));
router.post('/emails/:id/forward', requireAuth, sendLimiter, attach, h(emails.forward));
router.get('/emails/:id/attachments/:attachmentId', requireAuth, h(emails.downloadAttachment));
router.delete('/emails/:id/attachments/:attachmentId', requireAuth, h(emails.removeAttachment));

// NLP / voice assistant
router.post('/nlp/process', requireAuth, nlpLimiter, h(nlp.processCommand));
router.post('/nlp/confirm', requireAuth, sendLimiter, attach, h(nlp.confirm));
router.post('/nlp/sessions', requireAuth, h(nlp.newSession));
router.get('/nlp/sessions/:id', requireAuth, h(nlp.getSession));
router.put('/nlp/sessions/:id/draft', requireAuth, h(nlp.syncDraft));
router.post('/nlp/sessions/:id/request-confirmation', requireAuth, h(nlp.requestConfirmation));
router.post('/nlp/sessions/:id/cancel', requireAuth, h(nlp.cancelSession));
router.get('/nlp/history', requireAuth, h(nlp.history));
router.delete('/nlp/history', requireAuth, h(nlp.clearHistory));

// Contacts
router.get('/contacts', requireAuth, h(contacts.list));
router.post('/contacts', requireAuth, h(contacts.create));
router.put('/contacts/:id', requireAuth, h(contacts.update));
router.delete('/contacts/:id', requireAuth, h(contacts.remove));

// Profile & settings
router.get('/profile', requireAuth, h(profile.get));
router.put('/profile', requireAuth, h(profile.update));
router.post('/profile/avatar', requireAuth, avatarUpload.single('avatar'), h(profile.uploadAvatar));
router.get('/settings', requireAuth, h(settings.get));
router.put('/settings', requireAuth, h(settings.update));

// Email provider accounts
router.get('/accounts', requireAuth, h(accounts.list));
router.post('/accounts', requireAuth, h(accounts.create));
router.put('/accounts/:id', requireAuth, h(accounts.update));
router.delete('/accounts/:id', requireAuth, h(accounts.remove));
router.post('/accounts/:id/test', requireAuth, h(accounts.test));
router.post('/accounts/:id/sync', requireAuth, h(accounts.sync));

// Notifications
router.get('/notifications', requireAuth, h(notifications.list));
router.put('/notifications/read-all', requireAuth, h(notifications.markAllRead));
router.put('/notifications/:id/read', requireAuth, h(notifications.markRead));

module.exports = router;
