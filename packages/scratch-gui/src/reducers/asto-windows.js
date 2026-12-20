const OPEN_ASTO_WINDOW = 'scratch-gui/asto-windows/OPEN';
const CLOSE_ASTO_WINDOW = 'scratch-gui/asto-windows/CLOSE';

const initialState = {
    packager: false,
    addons: false,
    addonsHash: ''
};

const reducer = function (state, action) {
    if (typeof state === 'undefined') state = initialState;
    switch (action.type) {
    case OPEN_ASTO_WINDOW:
        return Object.assign({}, state, {
            [action.window]: true,
            ...(action.hash !== undefined ? {addonsHash: action.hash} : {})
        });
    case CLOSE_ASTO_WINDOW:
        return Object.assign({}, state, {
            [action.window]: false
        });
    default:
        return state;
    }
};

const openAstoWindow = function (windowName, hash) {
    return {
        type: OPEN_ASTO_WINDOW,
        window: windowName,
        hash
    };
};

const closeAstoWindow = function (windowName) {
    return {
        type: CLOSE_ASTO_WINDOW,
        window: windowName
    };
};

export {
    reducer as default,
    initialState as astoWindowsInitialState,
    openAstoWindow,
    closeAstoWindow,
    OPEN_ASTO_WINDOW,
    CLOSE_ASTO_WINDOW
};
