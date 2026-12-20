import { fakeBrowser } from 'wxt/testing';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

fakeBrowser.i18n.getUILanguage = () => 'en-US';
