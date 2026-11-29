'use strict';
'require view';
'require rpc';
'require ui';

var callGetGroups = rpc.declare({ object: 'pbr-groups', method: 'get_groups' });
var callSaveChunk = rpc.declare({ object: 'pbr-groups', method: 'save_chunk', params: ['idx', 'total', 'chunk'] });
var callAddItem = rpc.declare({ object: 'pbr-groups', method: 'add_item', params: ['group_id', 'kind', 'value'] });
var callApply = rpc.declare({ object: 'pbr-groups', method: 'apply' });
var callSetMonitor = rpc.declare({ object: 'pbr-groups', method: 'set_monitor', params: ['enabled'] });
var callClearLog = rpc.declare({ object: 'pbr-groups', method: 'clear_log' });
var callGetRecent = rpc.declare({ object: 'pbr-groups', method: 'get_recent_queries' });

return view.extend({
	groups: [],
	interfaces: ['awg0'],
	searchQuery: '',
	dirty: false,
	activeMainTab: 'groups',
	monitorEnabled: false,
	monitorEntries: [],
	monitorFilter: '',
	onlyDirect: false,
	autoRefreshTimer: null,
	selectedTargetGroupId: '',

	load: function() {
		return Promise.all([callGetGroups(), callGetRecent()]);
	},

	genId: function() {
		return Math.random().toString(16).slice(2, 10);
	},

	normList: function(arr) {
		var seen = {};
		var out = [];
		(arr || []).forEach(function(item) {
			var val = (typeof item === 'string') ? item.trim() : ((item && item.value) ? String(item.value).trim() : '');
			var en = (typeof item === 'string') ? true : (item && item.enable !== false);
			if (val && !seen[val]) {
				seen[val] = true;
				out.push({ value: val, enable: en });
			}
		});
		return out;
	},

	normGroups: function(rawGroups) {
		var self = this;
		return (rawGroups || []).map(function(g) {
			return {
				id: g.id || self.genId(),
				name: g.name || 'Unnamed',
				enable: !!g.enable,
				interface: g.interface || 'awg0',
				domains: self.normList(g.domains),
				subnets: self.normList(g.subnets)
			};
		});
	},

	countEnabled: function(arr) {
		var n = 0;
		(arr || []).forEach(function(x) { if (x.enable !== false) n++; });
		return n;
	},

	getStats: function() {
		var self = this;
		var activeGroups = 0, domains = 0, subnets = 0;
		this.groups.forEach(function(g) {
			if (g.enable) {
				activeGroups++;
				domains += self.countEnabled(g.domains);
				subnets += self.countEnabled(g.subnets);
			}
		});
		return { activeGroups: activeGroups, domains: domains, subnets: subnets };
	},

	renderStats: function() {
		var s = this.getStats();
		var el = document.getElementById('pbr-groups-stats');
		if (el) {
			el.textContent = 'Активных групп: ' + s.activeGroups + ' / ' + this.groups.length +
				' | Активных доменов: ' + s.domains + ' | Подсетей: ' + s.subnets +
				(this.dirty ? ' (есть несохранённые изменения)' : '');
		}
	},

	addToGroup: function(groupId, value, kind) {
		var self = this;
		var g = null;
		this.groups.forEach(function(item) {
			if (item.id === groupId) g = item;
		});
		if (!g) return;
		var list = (kind === 'subnet') ? g.subnets : g.domains;
		var exists = list.some(function(x) { return x.value === value; });
		if (exists) {
			ui.addNotification(null, E('p', value + ' уже есть в группе «' + g.name + '».'), 'info');
			return;
		}
		callAddItem(groupId, kind, value).then(function(res) {
			if (!res || !res.ok) {
				throw new Error((res && res.error) || 'Ошибка добавления');
			}
			if (!res.duplicate) {
				list.unshift({ value: value, enable: true });
			}
			self.dirty = true;
			self.renderStats();
			self.refreshList();
			ui.addNotification(null, E('p', 'Добавлено ' + value + ' → «' + g.name + '». Нажмите «Сохранить и применить».'), 'info');
		}).catch(function(err) {
			ui.addNotification(null, E('p', 'Ошибка: ' + err.message), 'error');
		});
	},

	openEditModal: function(group, isNew) {
		var self = this;
		var draftDomains = group.domains.map(function(x) { return { value: x.value, enable: x.enable }; });
		var draftSubnets = group.subnets.map(function(x) { return { value: x.value, enable: x.enable }; });
		var activeTab = 'domains';
		var filterText = '';
		var page = 0;
		var pageSize = 50;

		var nameInput = E('input', {
			'type': 'text',
			'class': 'cbi-input-text',
			'style': 'width: 100%;',
			'value': group.name || '',
			'placeholder': 'Название группы (например: YouTube)'
		});

		var ifaceSelect = E('select', {
			'class': 'cbi-input-select',
			'style': 'width: 100%;'
		}, this.interfaces.map(function(iface) {
			return E('option', {
				'value': iface,
				'selected': (group.interface === iface) ? 'selected' : null
			}, iface);
		}));

		var tabDomBtn = E('button', { 'class': 'btn cbi-button-action' }, '');
		var tabSubBtn = E('button', { 'class': 'btn' }, '');
		var filterInput = E('input', {
			'type': 'text',
			'class': 'cbi-input-text',
			'placeholder': 'Фильтр в списке...',
			'style': 'flex: 1; min-width: 160px;'
		});
		var addInput = E('input', {
			'type': 'text',
			'class': 'cbi-input-text',
			'placeholder': 'Добавить домен или IP (можно через пробел/запятую)',
			'style': 'flex: 2; min-width: 220px;'
		});
		var listHost = E('div', { 'style': 'max-height: 360px; overflow-y: auto; border: 1px solid #ddd; border-radius: 4px;' });
		var pagerHost = E('div', { 'style': 'display: flex; justify-content: space-between; align-items: center; margin-top: 8px;' });

		function currentList() {
			return activeTab === 'domains' ? draftDomains : draftSubnets;
		}

		function updateTabLabels() {
			tabDomBtn.textContent = 'Домены (' + self.countEnabled(draftDomains) + '/' + draftDomains.length + ')';
			tabSubBtn.textContent = 'IPv4-подсети (' + self.countEnabled(draftSubnets) + '/' + draftSubnets.length + ')';
			tabDomBtn.className = activeTab === 'domains' ? 'btn cbi-button-action' : 'btn';
			tabSubBtn.className = activeTab === 'subnets' ? 'btn cbi-button-action' : 'btn';
		}

		function renderItems() {
			updateTabLabels();
			while (listHost.firstChild) listHost.removeChild(listHost.firstChild);
			while (pagerHost.firstChild) pagerHost.removeChild(pagerHost.firstChild);

			var list = currentList();
			var q = filterText.toLowerCase();
			var filtered = [];
			list.forEach(function(item, idx) {
				if (!q || item.value.toLowerCase().indexOf(q) !== -1) {
					filtered.push({ item: item, idx: idx });
				}
			});

			var totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
			if (page >= totalPages) page = totalPages - 1;
			var slice = filtered.slice(page * pageSize, (page + 1) * pageSize);

			var tbl = E('table', { 'class': 'table cbi-section-table', 'style': 'margin: 0;' });
			if (slice.length === 0) {
				tbl.appendChild(E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td', 'style': 'text-align: center; color: #888;' }, 'Пусто')
				]));
			} else {
				slice.forEach(function(entry) {
					var it = entry.item;
					var chk = E('input', {
						'type': 'checkbox',
						'checked': it.enable ? 'checked' : null,
						'change': function(ev) {
							it.enable = ev.target.checked;
							updateTabLabels();
						}
					});
					tbl.appendChild(E('tr', { 'class': 'tr' }, [
						E('td', { 'class': 'td', 'style': 'width: 40px;' }, chk),
						E('td', {
							'class': 'td',
							'style': 'font-family: monospace; font-size: 12px;' + (it.enable ? '' : ' text-decoration: line-through; color: #888;')
						}, it.value),
						E('td', { 'class': 'td right', 'style': 'width: 80px;' }, [
							E('button', {
								'class': 'btn cbi-button-remove',
								'style': 'padding: 2px 8px;',
								'click': function() {
									list.splice(entry.idx, 1);
									renderItems();
								}
							}, '✕')
						])
					]));
				});
			}
			listHost.appendChild(tbl);

			var info = E('span', { 'style': 'font-size: 12px; color: #666;' },
				'Показано ' + slice.length + ' из ' + filtered.length + ' (стр. ' + (page + 1) + '/' + totalPages + ')');
			var prevBtn = E('button', {
				'class': 'btn',
				'disabled': page <= 0 ? 'disabled' : null,
				'click': function() { page--; renderItems(); }
			}, '←');
			var nextBtn = E('button', {
				'class': 'btn',
				'disabled': page >= totalPages - 1 ? 'disabled' : null,
				'click': function() { page++; renderItems(); }
			}, '→');
			pagerHost.appendChild(info);
			pagerHost.appendChild(E('div', {}, [prevBtn, ' ', nextBtn]));
		}

		function addEntries() {
			var raw = addInput.value.trim();
			if (!raw) return;
			var list = currentList();
			var existing = {};
			list.forEach(function(x) { existing[x.value] = true; });
			raw.split(/[\s,;]+/).forEach(function(token) {
				var v = token.trim();
				if (v && !existing[v]) {
					existing[v] = true;
					list.unshift({ value: v, enable: true });
				}
			});
			addInput.value = '';
			page = 0;
			renderItems();
		}

		tabDomBtn.addEventListener('click', function() { activeTab = 'domains'; page = 0; renderItems(); });
		tabSubBtn.addEventListener('click', function() { activeTab = 'subnets'; page = 0; renderItems(); });
		filterInput.addEventListener('input', function(ev) { filterText = ev.target.value; page = 0; renderItems(); });
		addInput.addEventListener('keydown', function(ev) { if (ev.key === 'Enter') { ev.preventDefault(); addEntries(); } });

		renderItems();

		ui.showModal((isNew ? 'Новая группа' : 'Редактировать: ' + group.name), [
			E('div', { 'style': 'display: grid; grid-template-columns: 2fr 1fr; gap: 10px; margin-bottom: 12px;' }, [
				E('div', {}, [
					E('label', { 'style': 'font-weight: bold; display: block; margin-bottom: 4px;' }, 'Название'),
					nameInput
				]),
				E('div', {}, [
					E('label', { 'style': 'font-weight: bold; display: block; margin-bottom: 4px;' }, 'Интерфейс'),
					ifaceSelect
				])
			]),
			E('div', { 'style': 'display: flex; gap: 8px; margin-bottom: 10px; flex-wrap: wrap;' }, [
				tabDomBtn,
				tabSubBtn,
				filterInput
			]),
			E('div', { 'style': 'display: flex; gap: 8px; margin-bottom: 10px;' }, [
				addInput,
				E('button', { 'class': 'btn cbi-button-add', 'click': addEntries }, '+ Добавить')
			]),
			listHost,
			pagerHost,
			E('div', { 'class': 'right', 'style': 'margin-top: 14px;' }, [
				E('button', { 'class': 'btn', 'click': ui.hideModal }, 'Отмена'),
				' ',
				E('button', {
					'class': 'btn cbi-button-save',
					'click': function() {
						group.name = nameInput.value.trim() || 'Без названия';
						group.interface = ifaceSelect.value;
						group.domains = draftDomains;
						group.subnets = draftSubnets;
						if (isNew) self.groups.unshift(group);
						self.dirty = true;
						ui.hideModal();
						self.refreshList();
					}
				}, 'Сохранить группу')
			])
		], 'cbi-modal');
	},

	refreshList: function() {
		var container = document.getElementById('pbr-groups-list');
		if (!container) return;
		while (container.firstChild) container.removeChild(container.firstChild);

		var self = this;
		var q = (this.searchQuery || '').toLowerCase();

		var table = E('table', { 'class': 'table cbi-section-table' }, [
			E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th', 'style': 'width: 60px;' }, 'Вкл'),
				E('th', { 'class': 'th' }, 'Группа'),
				E('th', { 'class': 'th', 'style': 'width: 170px;' }, 'Домены / IP'),
				E('th', { 'class': 'th', 'style': 'width: 120px;' }, 'Интерфейс'),
				E('th', { 'class': 'th right', 'style': 'width: 180px;' }, 'Действия')
			])
		]);

		var shown = 0;
		this.groups.forEach(function(g, idx) {
			if (q) {
				var inName = (g.name || '').toLowerCase().indexOf(q) !== -1;
				var inDom = (g.domains || []).some(function(d) { return d.value.toLowerCase().indexOf(q) !== -1; });
				var inSub = (g.subnets || []).some(function(s) { return s.value.toLowerCase().indexOf(q) !== -1; });
				if (!inName && !inDom && !inSub) return;
			}
			shown++;

			var checkbox = E('input', {
				'type': 'checkbox',
				'checked': g.enable ? 'checked' : null,
				'change': function(ev) {
					g.enable = ev.target.checked;
					self.dirty = true;
					self.renderStats();
				}
			});

			var ifaceSel = E('select', {
				'class': 'cbi-input-select',
				'style': 'width: 100%;',
				'change': function(ev) {
					g.interface = ev.target.value;
					self.dirty = true;
					self.renderStats();
				}
			}, self.interfaces.map(function(iface) {
				return E('option', {
					'value': iface,
					'selected': (g.interface === iface) ? 'selected' : null
				}, iface);
			}));

			var domText = self.countEnabled(g.domains) + '/' + g.domains.length;
			var subText = self.countEnabled(g.subnets) + '/' + g.subnets.length;

			table.appendChild(E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td' }, checkbox),
				E('td', { 'class': 'td', 'style': 'font-weight: 600;' }, g.name),
				E('td', { 'class': 'td' }, domText + ' | ' + subText),
				E('td', { 'class': 'td' }, ifaceSel),
				E('td', { 'class': 'td right' }, [
					E('button', {
						'class': 'btn cbi-button-edit',
						'click': function() { self.openEditModal(g, false); }
					}, 'Изменить'),
					' ',
					E('button', {
						'class': 'btn cbi-button-remove',
						'click': function() {
							if (confirm('Удалить группу "' + g.name + '"?')) {
								self.groups.splice(idx, 1);
								self.dirty = true;
								self.refreshList();
							}
						}
					}, 'Удалить')
				])
			]));
		});

		if (shown === 0) {
			table.appendChild(E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td', 'colspan': '5', 'style': 'text-align: center; color: #888;' }, 'Ничего не найдено')
			]));
		}

		container.appendChild(table);
		this.renderStats();
	},

	refreshMonitor: function() {
		var container = document.getElementById('pbr-monitor-list');
		var toggleBtn = document.getElementById('pbr-monitor-toggle');
		if (!container) return;

		if (toggleBtn) {
			toggleBtn.textContent = this.monitorEnabled ? 'Мониторинг: ВКЛ (выключить)' : 'Мониторинг: ВЫКЛ (включить)';
			toggleBtn.className = this.monitorEnabled ? 'btn cbi-button-positive' : 'btn';
		}

		while (container.firstChild) container.removeChild(container.firstChild);

		var self = this;
		if (!this.selectedTargetGroupId && this.groups.length) {
			this.selectedTargetGroupId = this.groups[0].id;
		}

		var q = (this.monitorFilter || '').toLowerCase();
		var tbl = E('table', { 'class': 'table cbi-section-table' }, [
			E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th', 'style': 'width: 120px;' }, 'Время'),
				E('th', { 'class': 'th' }, 'Домен'),
				E('th', { 'class': 'th', 'style': 'width: 130px;' }, 'IP ответа'),
				E('th', { 'class': 'th', 'style': 'width: 110px;' }, 'Клиент'),
				E('th', { 'class': 'th', 'style': 'width: 170px;' }, 'Маршрут'),
				E('th', { 'class': 'th right', 'style': 'width: 260px;' }, 'Добавить в группу')
			])
		]);

		var shown = 0;
		(this.monitorEntries || []).forEach(function(e) {
			if (self.onlyDirect && e.via_pbr) return;
			if (q) {
				var hit = (e.domain || '').toLowerCase().indexOf(q) !== -1 ||
					(e.ip || '').indexOf(q) !== -1 ||
					(e.client || '').indexOf(q) !== -1;
				if (!hit) return;
			}
			shown++;

			var routeBadge;
			if (e.via_pbr) {
				routeBadge = E('span', {
					'style': 'display: inline-block; padding: 2px 8px; border-radius: 4px; background: #2e7d32; color: #fff; font-size: 12px;'
				}, 'awg0' + (e.group ? ' (' + e.group + ')' : ' (nftset)'));
			} else {
				routeBadge = E('span', {
					'style': 'display: inline-block; padding: 2px 8px; border-radius: 4px; background: #757575; color: #fff; font-size: 12px;'
				}, 'WAN (напрямую)');
			}

			var grpSel = E('select', {
				'class': 'cbi-input-select',
				'style': 'width: 130px; font-size: 12px;'
			}, self.groups.map(function(g) {
				return E('option', {
					'value': g.id,
					'selected': (g.id === self.selectedTargetGroupId) ? 'selected' : null
				}, g.name);
			}));

			var addDomBtn = E('button', {
				'class': 'btn cbi-button-add',
				'style': 'padding: 2px 8px; font-size: 12px;',
				'click': function() {
					self.selectedTargetGroupId = grpSel.value;
					self.addToGroup(grpSel.value, e.domain, 'domain');
				}
			}, '+ Домен');

			var actionNodes = [grpSel, ' ', addDomBtn];
			if (e.ip) {
				actionNodes.push(' ');
				actionNodes.push(E('button', {
					'class': 'btn',
					'style': 'padding: 2px 8px; font-size: 12px;',
					'click': function() {
						self.selectedTargetGroupId = grpSel.value;
						self.addToGroup(grpSel.value, e.ip + '/32', 'subnet');
					}
				}, '+ IP'));
			}

			tbl.appendChild(E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td', 'style': 'font-size: 12px; color: #666;' }, e.time || ''),
				E('td', { 'class': 'td', 'style': 'font-family: monospace; font-size: 12px;' }, e.domain),
				E('td', { 'class': 'td', 'style': 'font-family: monospace; font-size: 12px;' }, e.ip || '—'),
				E('td', { 'class': 'td', 'style': 'font-size: 12px;' }, e.client),
				E('td', { 'class': 'td' }, routeBadge),
				E('td', { 'class': 'td right', 'style': 'white-space: nowrap;' }, actionNodes)
			]));
		});

		if (shown === 0) {
			var msg = this.monitorEnabled
				? 'Запросов пока нет (откройте сайт на устройстве и нажмите «Обновить»).'
				: 'Мониторинг выключен. Включите его кнопкой выше, чтобы видеть DNS-запросы.';
			tbl.appendChild(E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td', 'colspan': '6', 'style': 'text-align: center; color: #888;' }, msg)
			]));
		}

		container.appendChild(tbl);
	},

	reloadMonitor: function() {
		var self = this;
		return callGetRecent().then(function(res) {
			self.monitorEnabled = !!(res && res.enabled);
			self.monitorEntries = (res && Array.isArray(res.entries)) ? res.entries : [];
			self.refreshMonitor();
		});
	},

	saveAndApply: function() {
		var self = this;
		ui.showModal('Применение...', [
			E('p', { 'class': 'spinning' }, 'Сохранение групп и перезапуск PBR / dnsmasq...')
		]);

		var payload = JSON.stringify({ groups: this.groups });
		var chunkSize = 24576;
		var chunks = [];
		for (var i = 0; i < payload.length; i += chunkSize) {
			chunks.push(payload.slice(i, i + chunkSize));
		}
		if (chunks.length === 0) chunks.push('{"groups":[]}');

		var chain = Promise.resolve();
		chunks.forEach(function(ch, idx) {
			chain = chain.then(function() {
				return callSaveChunk(idx, chunks.length, ch).then(function(res) {
					if (!res || !res.ok) {
						throw new Error((res && res.error) || 'Ошибка сохранения фрагмента ' + idx);
					}
				});
			});
		});

		return chain.then(function() {
			return callApply();
		}).then(function(res) {
			self.dirty = false;
			ui.hideModal();
			self.renderStats();
			ui.addNotification(null, E('p', 'Применено: ' + res.domains + ' доменов и ' + res.subnets + ' подсетей для awg0 (службы перезапускаются в фоне ~5 сек).'), 'info');
			if (self.activeMainTab === 'monitor') {
				setTimeout(function() { self.reloadMonitor(); }, 3000);
			}
		}).catch(function(err) {
			ui.hideModal();
			ui.addNotification(null, E('p', 'Ошибка: ' + err.message), 'error');
		});
	},

	switchMainTab: function(tab) {
		this.activeMainTab = tab;
		var gPane = document.getElementById('pbr-pane-groups');
		var mPane = document.getElementById('pbr-pane-monitor');
		var gTab = document.getElementById('pbr-tab-groups');
		var mTab = document.getElementById('pbr-tab-monitor');
		if (gPane && mPane) {
			gPane.style.display = (tab === 'groups') ? '' : 'none';
			mPane.style.display = (tab === 'monitor') ? '' : 'none';
		}
		if (gTab && mTab) {
			gTab.className = (tab === 'groups') ? 'cbi-tab' : 'cbi-tab-disabled';
			mTab.className = (tab === 'monitor') ? 'cbi-tab' : 'cbi-tab-disabled';
		}
		if (tab === 'monitor') {
			this.reloadMonitor();
		}
	},

	render: function(results) {
		var self = this;
		var data = results[0] || {};
		var mon = results[1] || {};
		this.groups = this.normGroups(data.groups);
		this.interfaces = (Array.isArray(data.interfaces) && data.interfaces.length) ? data.interfaces : ['awg0', 'wan', 'ignore'];
		this.monitorEnabled = !!mon.enabled;
		this.monitorEntries = Array.isArray(mon.entries) ? mon.entries : [];

		var searchInput = E('input', {
			'type': 'text',
			'class': 'cbi-input-text',
			'placeholder': 'Поиск по группе, домену или IP...',
			'style': 'width: 280px;',
			'input': function(ev) {
				self.searchQuery = ev.target.value;
				self.refreshList();
			}
		});

		var fileInput = E('input', {
			'type': 'file',
			'accept': '.json,.mtrickle',
			'style': 'display: none;',
			'change': function(ev) {
				var file = ev.target.files[0];
				if (!file) return;
				var reader = new FileReader();
				reader.onload = function(e) {
					try {
						var parsed = JSON.parse(e.target.result);
						if (!parsed || !Array.isArray(parsed.groups)) throw new Error('Неверный формат файла');
						if (parsed.groups[0] && Array.isArray(parsed.groups[0].rules)) {
							self.groups = parsed.groups.map(function(g) {
								var doms = [], subs = [], seenD = {}, seenS = {};
								(g.rules || []).forEach(function(r) {
									var val = (r.rule || '').trim();
									if (!val) return;
									if (r.type === 'namespace' || r.type === 'domain') {
										if (!seenD[val]) { seenD[val] = true; doms.push({ value: val, enable: r.enable !== false }); }
									} else if (r.type === 'subnet') {
										if (!seenS[val]) { seenS[val] = true; subs.push({ value: val, enable: r.enable !== false }); }
									} else if (r.type === 'wildcard') {
										if (val === 'aiplatform.*.rep.googleapis.com') val = 'rep.googleapis.com';
										else if (val.indexOf('*.') === 0) val = val.slice(2);
										if (val && !seenD[val]) { seenD[val] = true; doms.push({ value: val, enable: r.enable !== false }); }
									}
								});
								return {
									id: g.id || self.genId(),
									name: g.name || 'Unnamed',
									enable: !!g.enable,
									interface: (g.interface === 'Mihomo' || !g.interface) ? 'awg0' : g.interface,
									domains: doms,
									subnets: subs
								};
							});
						} else {
							self.groups = self.normGroups(parsed.groups);
						}
						self.dirty = true;
						self.refreshList();
						ui.addNotification(null, E('p', 'Импортировано групп: ' + self.groups.length + '. Нажмите «Сохранить и применить».'), 'info');
					} catch (err) {
						ui.addNotification(null, E('p', 'Ошибка импорта: ' + err.message), 'error');
					}
				};
				reader.readAsText(file);
			}
		});

		var monSearchInput = E('input', {
			'type': 'text',
			'class': 'cbi-input-text',
			'placeholder': 'Фильтр по домену, IP или клиенту...',
			'style': 'width: 240px;',
			'input': function(ev) {
				self.monitorFilter = ev.target.value;
				self.refreshMonitor();
			}
		});

		var onlyDirectChk = E('input', {
			'type': 'checkbox',
			'change': function(ev) {
				self.onlyDirect = ev.target.checked;
				self.refreshMonitor();
			}
		});

		var autoRefreshChk = E('input', {
			'type': 'checkbox',
			'change': function(ev) {
				if (self.autoRefreshTimer) {
					clearInterval(self.autoRefreshTimer);
					self.autoRefreshTimer = null;
				}
				if (ev.target.checked) {
					self.autoRefreshTimer = setInterval(function() {
						if (self.activeMainTab === 'monitor') self.reloadMonitor();
					}, 5000);
				}
			}
		});

		var standaloneUrl = 'http://' + location.hostname + ':8088/' +
			((window.L && L.env && L.env.sessionid) ? ('#sid=' + encodeURIComponent(L.env.sessionid)) : '');

		var openStandaloneBtn = E('button', {
			'type': 'button',
			'class': 'btn cbi-button-action',
			'click': function() {
				window.open(standaloneUrl, '_blank', 'noopener');
			}
		}, 'Открыть веб-интерфейс (:8088)');

		var viewEl = E('div', { 'class': 'cbi-map' }, [
			E('div', { 'style': 'display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 8px;' }, [
				E('div', {}, [
					E('h2', { 'style': 'margin-bottom: 4px;' }, 'PBR Extended'),
					E('div', { 'class': 'cbi-map-descr' }, 'Управление группами доменов и подсетей для Policy Routing (awg0 / sing-box) + живой мониторинг DNS.')
				]),
				openStandaloneBtn
			]),
			E('div', { 'id': 'pbr-groups-stats', 'style': 'margin-bottom: 12px; font-weight: bold;' }, ''),
			E('ul', { 'class': 'cbi-tabmenu' }, [
				E('li', { 'id': 'pbr-tab-groups', 'class': 'cbi-tab' }, [
					E('a', { 'href': '#', 'click': function(ev) { ev.preventDefault(); self.switchMainTab('groups'); } }, 'Группы правил')
				]),
				E('li', { 'id': 'pbr-tab-monitor', 'class': 'cbi-tab-disabled' }, [
					E('a', { 'href': '#', 'click': function(ev) { ev.preventDefault(); self.switchMainTab('monitor'); } }, 'Мониторинг DNS')
				])
			]),
			E('div', { 'id': 'pbr-pane-groups' }, [
				E('div', { 'style': 'display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 12px 0;' }, [
					searchInput,
					E('button', {
						'class': 'btn cbi-button-add',
						'click': function() {
							self.openEditModal({
								id: self.genId(),
								name: '',
								enable: true,
								interface: 'awg0',
								domains: [],
								subnets: []
							}, true);
						}
					}, '+ Новая группа'),
					E('button', { 'class': 'btn', 'click': function() { fileInput.click(); } }, 'Импорт JSON / .mtrickle'),
					E('button', {
						'class': 'btn',
						'click': function() {
							var blob = new Blob([JSON.stringify({ groups: self.groups }, null, 2)], { type: 'application/json' });
							var a = document.createElement('a');
							a.href = URL.createObjectURL(blob);
							a.download = 'pbr-groups.json';
							a.click();
						}
					}, 'Экспорт JSON'),
					E('button', {
						'class': 'btn cbi-button-apply',
						'style': 'margin-left: auto;',
						'click': function() { self.saveAndApply(); }
					}, 'Сохранить и применить'),
					fileInput
				]),
				E('div', { 'id': 'pbr-groups-list', 'class': 'cbi-section' })
			]),
			E('div', { 'id': 'pbr-pane-monitor', 'style': 'display: none;' }, [
				E('div', { 'style': 'display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 12px 0;' }, [
					E('button', {
						'id': 'pbr-monitor-toggle',
						'class': 'btn',
						'click': function() {
							var target = !self.monitorEnabled;
							callSetMonitor(target).then(function() {
								return self.reloadMonitor();
							});
						}
					}, 'Мониторинг'),
					E('button', { 'class': 'btn', 'click': function() { self.reloadMonitor(); } }, 'Обновить'),
					E('button', {
						'class': 'btn cbi-button-remove',
						'click': function() { callClearLog().then(function() { return self.reloadMonitor(); }); }
					}, 'Очистить лог'),
					monSearchInput,
					E('label', { 'style': 'display: inline-flex; align-items: center; gap: 4px;' }, [onlyDirectChk, 'Только WAN']),
					E('label', { 'style': 'display: inline-flex; align-items: center; gap: 4px;' }, [autoRefreshChk, 'Авто (5с)']),
					E('button', {
						'class': 'btn cbi-button-apply',
						'style': 'margin-left: auto;',
						'click': function() { self.saveAndApply(); }
					}, 'Сохранить и применить')
				]),
				E('div', { 'id': 'pbr-monitor-list', 'class': 'cbi-section' })
			])
		]);

		setTimeout(function() {
			self.refreshList();
			self.refreshMonitor();
		}, 0);
		return viewEl;
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
