/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { id } from './util/id.js';
import { MiUser } from './User.js';
import type { AgentScope, validateAgentRequest } from '@/core/agent-protocol.js';

export type AgentImage = { data: string; alt: string; sensitive: boolean };
export type AgentProfile = { id: string; name: string; icon: string; avatar?: string; botUsername?: string; ownerId?: string; };
export type AgentSettings = {
	name: string;
	icon: string;
	avatar?: string;
	notify: boolean;
	review: boolean;
	thirdParty: boolean;
	scopes: AgentScope[];
};

@Entity('agent')
export class MiAgent {
	@PrimaryColumn(id())
	public id: string;

	@Index()
	@Column(id())
	public ownerId: string;

	@ManyToOne(() => MiUser, { onDelete: 'CASCADE' })
	@JoinColumn({ name: 'ownerId' })
	public owner: MiUser;

	@Index('IDX_agent_bot_user', { unique: true })
	@Column({ ...id(), nullable: true })
	public botUserId: string | null;

	@ManyToOne(() => MiUser, { onDelete: 'CASCADE', nullable: true })
	@JoinColumn({ name: 'botUserId', foreignKeyConstraintName: 'FK_agent_bot_user' })
	public bot: MiUser | null;

	@Column('varchar')
	public clientId: string;

	@Column('varchar')
	public redirect: string;

	@Column('jsonb')
	public settings: AgentSettings & {
		// Server-only, consumed once by getConnection under the agent row lock.
		pendingWelcome?: { reconnected: boolean; added: AgentScope[] };
	};

	@Column('varchar', { default: 'owner' })
	public policy: 'owner' | 'mutual' | 'public';

	@Column('varchar', { default: 'active' })
	public state: 'active' | 'paused' | 'revoked';

	@Column('varchar')
	public connection: string;

	@Index({ unique: true })
	@Column('varchar', { nullable: true })
	public tokenDigest: string | null;

	@Column('timestamptz')
	public expiresAt: Date;

	@Column('timestamptz', { nullable: true })
	public lastUsedAt: Date | null;
}

@Entity('agent_grant')
export class MiAgentGrant {
	@PrimaryColumn('varchar')
	public id: string;

	@Index()
	@Column('timestamptz')
	public expiresAt: Date;

	@Column('jsonb')
	public request: ReturnType<typeof validateAgentRequest>;

	@Index({ unique: true })
	@Column('varchar', { nullable: true })
	public codeDigest: string | null;

	@Column('jsonb', { nullable: true })
	public approval: { ownerId: string; settings: AgentSettings; agentId?: string; connection?: string; } | null;

	@Column('varchar', { nullable: true })
	public usedConnection: string | null;
}

@Entity('agent_operation')
@Index(['connection', 'requestId'], { unique: true })
@Index(['agentId', 'id'])
export class MiAgentOperation {
	@PrimaryColumn(id())
	public id: string;

	@Column(id())
	public agentId: string;

	@ManyToOne(() => MiAgent, { onDelete: 'CASCADE' })
	@JoinColumn({ name: 'agentId' })
	public agent: MiAgent;

	@Column('varchar')
	public connection: string;

	@Column('varchar')
	public requestId: string;

	@Column('varchar')
	public digest: string;

	@Column('timestamptz')
	public createdAt: Date;

	@Column('varchar')
	public scope: AgentScope;

	@Column('varchar')
	public status: 'saved' | 'pending' | 'published' | 'rejected' | 'deleted' | 'done';

	@Column('jsonb', { nullable: true })
	public payload: { text: string; images?: AgentImage[]; author: AgentProfile; actor?: 'bot' | 'owner'; username?: string; visibility?: 'public' | 'home' | 'followers'; mentionId?: string; } | null;

	@Column('varchar', { nullable: true })
	public noteId: string | null;

	@Column('boolean', { default: false })
	public read: boolean;

	@Column('boolean', { default: false })
	public notify: boolean;
}

@Entity('agent_mute')
export class MiAgentMute {
	@PrimaryColumn(id())
	public viewerId: string;

	@ManyToOne(() => MiUser, { onDelete: 'CASCADE' })
	@JoinColumn({ name: 'viewerId' })
	public viewer: MiUser;

	@PrimaryColumn('varchar')
	public target: string;
}

@Entity('agent_mention')
@Index('IDX_agent_mention_wake', ['wakeAt'])
@Index(['agentId', 'state', 'noteId'])
export class MiAgentMention {
	@PrimaryColumn(id())
	public noteId: string;

	@PrimaryColumn(id())
	public agentId: string;

	@ManyToOne(() => MiAgent, { onDelete: 'CASCADE' })
	@JoinColumn({ name: 'agentId' })
	public agent: MiAgent;

	@Column('varchar')
	public state: 'private' | 'waiting' | 'pending' | 'done';

	@Column('varchar', { nullable: true })
	public eventId: string | null;

	@Column('timestamptz', { nullable: true })
	public wakeAt: Date | null;

	@Column('integer', { default: 0 })
	public attempts: number;
}
