import { createCfg } from "../utils/settings.client";

const SettingsMixin = {
	name: "settings-mixin",
	created(this: any) {
		this.cfg = createCfg(this.broker);
	},
	events: {
		"settings.changed"(this: any, ctx: { params: { keys: string[]; version?: number } }) {
			this.cfg.invalidate(ctx.params.keys ?? []);
		},
	},
};

export default SettingsMixin;
