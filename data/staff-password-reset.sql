-- ─────────────────────────────────────────────────────────────────────────────
-- Staff password reset hardening (production — TypeORM synchronize is off)
--
--  1. password_reset_links — single-use reset / set-password links. Only the
--     SHA-256 hash of the token is stored; a link works once and expires
--     (30 minutes for "Forgot password", 24 hours after an administrator reset).
--  2. user.failed_login_attempts / user.locked_until — sign-in lockout
--     (5 wrong passwords → locked for 15 minutes).
--
-- The old table password_reset_tokens (emailed 6-digit codes) is no longer
-- used by the API. It is left in place; drop it once you are sure nothing else
-- reads it:   DROP TABLE IF EXISTS password_reset_tokens;
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `password_reset_links` (
  `id`          varchar(36)  NOT NULL,
  `userId`      varchar(36)  NOT NULL,
  `tokenHash`   varchar(64)  NOT NULL,
  `purpose`     enum('SELF_SERVICE','ADMIN') NOT NULL DEFAULT 'SELF_SERVICE',
  `expiresAt`   datetime     NOT NULL,
  `usedAt`      datetime     DEFAULT NULL,
  `requestedBy` varchar(255) DEFAULT NULL,
  `requestedIp` varchar(64)  DEFAULT NULL,
  `createdAt`   datetime(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `UQ_prl_token_hash` (`tokenHash`),
  KEY `IDX_prl_user_created` (`userId`, `createdAt`),
  CONSTRAINT `FK_prl_user` FOREIGN KEY (`userId`) REFERENCES `user` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE `user`
  ADD COLUMN `failed_login_attempts` int NOT NULL DEFAULT 0,
  ADD COLUMN `locked_until` datetime NULL DEFAULT NULL;

-- Users whose password was set by an administrator reset (shared default
-- password) before this release still have that password. To force them onto
-- a link, an administrator runs "Reset password" for each of them again.
