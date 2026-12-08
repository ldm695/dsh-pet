/**
 * 「桌宠配置」面板的草稿与保存：条目切换、实例列表的读入、面板装配与两个写接口。
 *
 * 编辑的是一份草稿（state.pets），只有点保存才写盘：main 条目连同全局字段走 PUT /config，
 * 其余条目走 POST /pet-config。单只宠物的字段与增删见 ./pet-card，条目级全局字段见 ./globals。
 * @module dsh-pet/src/standalone/settings-page/script/pets
 */
import { petPacksScript } from './pet-packs.ts';
import { configDraftScript } from './config-draft.ts';
import { configModelScript } from './config-model.ts';
import { petSaveScript } from './pet-save.ts';

/** 生成宠物面板片段。 */
export function petsScript(): string {
  return `
function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function allPetIds() {
  return Object.values(state.pets).flatMap((pets) => (Array.isArray(pets) ? pets.map((pet) => String(pet.id)) : []));
}

${petPacksScript()}

${configDraftScript()}

${configModelScript()}

${petSaveScript()}

function initDrafts(config) {
  state.config = config;
  state.globals = pickGlobals(config.main);
  applyFontFamily(state.globals.font);
  applyUiTheme(state.globals.uiTheme);
  state.pets = {};
  state.prompts = {};
  for (const key of Object.keys(config)) {
    const conf = config[key];
    if (!conf || !Array.isArray(conf.pets)) continue;
    state.pets[key] = cloneJson(conf.pets);
    if (typeof conf.whisperPrompt === 'string') state.prompts[key] = conf.whisperPrompt;
  }
  if (!state.pets.main) state.pets.main = [];
  if (!state.pets[state.entry]) state.entry = 'main';
  captureConfigBaseline();
}

function currentPets() {
  return state.pets[state.entry] || [];
}

function selectSettingsPet(entry, petId) {
  const list = state.pets[entry];
  if (!Array.isArray(list)) return false;
  const index = list.findIndex((pet) => String(pet.id) === petId);
  if (index < 0) return false;
  state.entry = entry;
  state.petIndex = index;
  renderPetsPanel();
  return true;
}

function renderPetsPanel() {
  const host = byId('pet-cards');
  if (!host) return;
  host.textContent = '';
  const keys = Object.keys(state.pets);
  host.append(entryToolbar(keys));
  host.append(petCard());
  const cards = globalCards();
  for (const category of Object.keys(cards)) {
    const target = byId('global-' + category);
    if (!target) continue;
    target.textContent = '';
    if (state.entry === 'main') {
      for (const builder of cards[category]) target.append(builder());
    }
  }
  if (typeof syncSettingCategories === 'function') syncSettingCategories();
}
`;
}
