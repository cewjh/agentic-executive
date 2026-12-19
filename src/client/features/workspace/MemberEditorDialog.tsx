import { type FormEvent, useEffect, useId, useState } from "react";
import type { User } from "../../../shared/types";
import { Button, Dialog, Input } from "../../components/ui";
import { ApiError, type CreateUserPayload } from "../../lib/api";
import * as m from "../../paraglide/messages.js";

export interface MemberEditorDialogProps {
	open: boolean;
	user: User | null;
	onClose: () => void;
	onSubmit: (payload: CreateUserPayload, userId?: string) => Promise<void>;
}

export function MemberEditorDialog({ open, user, onClose, onSubmit }: MemberEditorDialogProps) {
	const idPrefix = useId();
	const [name, setName] = useState("");
	const [email, setEmail] = useState("");
	const [role, setRole] = useState("");
	const [department, setDepartment] = useState("");
	const [weeklyCapacityHours, setWeeklyCapacityHours] = useState("40");
	const [error, setError] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		if (!open) return;
		setError(null);
		if (user) {
			setName(user.name);
			setEmail(user.email);
			setRole(user.role);
			setDepartment(user.department);
			setWeeklyCapacityHours(String(user.weeklyCapacityHours));
		} else {
			setName("");
			setEmail("");
			setRole("");
			setDepartment("");
			setWeeklyCapacityHours("40");
		}
	}, [open, user]);

	const handleSubmit = async (e: FormEvent) => {
		e.preventDefault();
		setError(null);
		setSaving(true);
		try {
			const cap = Number.parseFloat(weeklyCapacityHours);
			await onSubmit(
				{
					name: name.trim(),
					email: email.trim(),
					role: role.trim(),
					department: department.trim(),
					weeklyCapacityHours: Number.isFinite(cap) && cap > 0 ? cap : 40,
				},
				user?.id,
			);
			onClose();
		} catch (err) {
			if (err instanceof ApiError && err.code === "email_already_exists") {
				setError(m.team_email_conflict());
			} else {
				setError(m.common_error_generic());
			}
		} finally {
			setSaving(false);
		}
	};

	return (
		<Dialog
			open={open}
			onClose={onClose}
			title={user ? m.team_edit_title() : m.team_create_title()}
			closeLabel={m.common_close()}
		>
			<form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3.5">
				<Input
					id={`${idPrefix}-name`}
					label={m.team_name_label()}
					value={name}
					onChange={(e) => setName(e.target.value)}
					required
				/>
				<Input
					id={`${idPrefix}-email`}
					type="email"
					label={m.team_email_label()}
					value={email}
					onChange={(e) => setEmail(e.target.value)}
					error={error ?? undefined}
					required
				/>
				<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
					<Input
						id={`${idPrefix}-role`}
						label={m.team_role_label()}
						value={role}
						onChange={(e) => setRole(e.target.value)}
						required
					/>
					<Input
						id={`${idPrefix}-dept`}
						label={m.team_department_label()}
						value={department}
						onChange={(e) => setDepartment(e.target.value)}
						required
					/>
				</div>
				<Input
					id={`${idPrefix}-cap`}
					type="number"
					min={1}
					max={168}
					step="1"
					label={m.team_capacity_label()}
					value={weeklyCapacityHours}
					onChange={(e) => setWeeklyCapacityHours(e.target.value)}
					required
				/>
				<div
					className="mt-2 flex items-center justify-end gap-2 border-t pt-3"
					style={{ borderColor: "var(--border-hairline)" }}
				>
					<Button variant="ghost" onClick={onClose}>
						{m.common_cancel()}
					</Button>
					<Button
						variant="primary"
						type="submit"
						disabled={saving || !name.trim() || !email.trim()}
					>
						{user ? m.common_save() : m.common_create()}
					</Button>
				</div>
			</form>
		</Dialog>
	);
}
