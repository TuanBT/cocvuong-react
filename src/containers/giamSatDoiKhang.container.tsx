import { Link } from 'react-router-dom';
import React, { Component, createRef, RefObject } from 'react';
import { database } from '../firebase';
import { ref, set, get, update, child, onValue, off, Database, DatabaseReference } from "../firebaseDb";
import logo from '../assets/img/logo.png';
import sound from '../assets/sound/School_Bell.mp3';
import { ToastContainer, toast } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';

// Import constants
import { COLORS } from '../constants/colors';
import { ROUNDS, REFEREE_COUNT, TIME_SCORE } from '../constants/rounds';

import { CombatScoreSession, SCORE_TICK_MS } from '../services/combatScoreSession';
import { DEFAULT_COMBAT_CONST, DEFAULT_MATCH_OBJ } from '../constants/settings';
import FitText from '../components/common/FitText';

// Import utils
import { convertWinLoseFormat } from '../utils/helpers';
import { getReadableTextColor } from '../utils/contrast';

// Import Score Sync utilities
import { subscribeScoreForGiamSat } from '../utils/scoreSync';

// Import Combat Write Service (logic ghi trận — dùng chung với bộ test e2e)
import {
    replaceFighter as replaceFighterWrite,
    commitRefereeScores,
    saveMatch as saveMatchData,
    saveMatchWin,
    setLastMatch,
    resetRefereeScores,
    canRescoreMatch,
    zeroRefereeScores,
    type CombatWriteContext,
} from '../services/combatWriteService';

import { subscribeSlotPresence } from '../services/firebaseService';
import { slotString } from '../services/accessCodeService';

import { AppUser } from '../services/authService';
import { SupervisorAccess } from '../components/tournament/RequestAccessPanel';
import CodeBoardModal from '../components/tournament/CodeBoardModal';
import { displayTournamentName, resetDemoTournament } from '../services/demoService';
import { AccountIdentityRow, AccountSignOutItem } from '../components/auth';
import NotificationBell from '../components/tournament/NotificationBell';

// Import Offline Service
import {
    isOnline,
    onNetworkChange,
    cacheCombatArena,
    getCachedCombatArena,
    smartSet,
    syncPendingWrites,
    getPendingWritesCount
} from '../services/offlineService';

// Import components
import FighterInfoModal from '../components/combat/FighterInfoModal';
import { cornerFlagSrc } from '../utils/flag';

// Import types
import {
    Tournament,
    TournamentSetting,
    CombatMatch,
    CombatArena,
    RefereeScore,
    Fighter,
    TournamentId,
} from '../types';

/**
 * Mau goc cho o diem lon va o giam dinh. Dam hon do/xanh thuan (#ff0000 /
 * #0000ff): do thuan choi gat tren may chieu va chu trang tren no kho doc,
 * xanh thuan thi toi han so voi do — cap nay can nhau hon ma van ro goc.
 */
const CORNER_RED = '#dc2626';  // Tailwind red-600
const CORNER_BLUE = '#1d4ed8'; // Tailwind blue-700

// Props interface
interface GiamSatDoiKhangProps {
    user: AppUser;
    access: SupervisorAccess;
}

// State interface
interface GiamSatDoiKhangState {
    data: any[];
    isShowFiveReferee: boolean;
    isPrioritizeUnitName: boolean;
    // Password modal
    showCodeBoard: boolean;
    // Arena selection modal
    // Match choose modal
    showModalChooseMatch: boolean;
    matchChooseValue: string;
    // Confirm modal
    showModalConfirm: boolean;
    confirmTitle: string;
    confirmBody: string;
    confirmWinnerColor: 'red' | 'blue' | null;
    // Shortcut modal
    showModalShortcut: boolean;
    // Quick menu dropdown
    showQuickMenu: boolean;
    // Fighter info modal
    showModalFighterInfo: boolean;
    // Display values
    tournamentName: string;
    arenaName: string;
    matchNo: number;
    matchType: string;
    matchCategory: string;
    matchTime: string;
    matchRound: string | number;
    redFighterName: string;
    redCode: string;
    redScore: number;
    blueFighterName: string;
    blueCode: string;
    blueScore: number;
    showMatchPrev: boolean;
    showMatchNext: boolean;
    iconWinRed: boolean;
    iconWinBlue: boolean;
    // Timer background color
    timerBgColor: string;
    // Score background colors
    redScoreBgColor: string;
    redScoreColor: string;
    blueScoreBgColor: string;
    blueScoreColor: string;
    // Referee scores
    refereeScores: Array<{ redScore: number; blueScore: number; redBg: string; redColor: string; blueBg: string; blueColor: string }>;
    /** Slot cua nhung may giam dinh dang mo — de ve den xanh tren tung o */
    onlineSlots: Set<string>;
    // Caution values
    remindRed: number;
    warningRed: number;
    medicalRed: number;
    fallRed: number;
    boundRed: number;
    remindBlue: number;
    warningBlue: number;
    medicalBlue: number;
    fallBlue: number;
    boundBlue: number;
    // Leg strike images
    redLegStrikeSrc: string;
    blueLegStrikeSrc: string;
    redLegStrikeActive: boolean;
    blueLegStrikeActive: boolean;
    // Visibility
    showRedFlag: boolean;
    showBlueFlag: boolean;
    showRedCaution: boolean;
    showBlueCaution: boolean;
    showInternetStatus: boolean;
    showHelpModal: boolean;
    // Offline mode
    isOffline: boolean;
    pendingWritesCount: number;
}

// Tournament info tuple type
type TournamentInfo = [number, string];

// Combat const type
interface CombatConstType {
    lastMatch: { no: number };
    referee: RefereeScore[];
    combat: CombatMatch[];
}

// Match object type
interface MatchObjType {
    match: { no: number; type: string; category: string; win: string };
    fighters: {
        redFighter: Fighter;
        blueFighter: Fighter;
    };
}

class GiamSatDoiKhangContainer extends Component<GiamSatDoiKhangProps, GiamSatDoiKhangState> {
    // Firebase listener references for cleanup
    firebaseListeners: DatabaseReference[] = [];

    // Score listener cleanup function
    scoreCleanup: (() => void) | null = null;
    
    // Offline network listener cleanup
    networkCleanup: (() => void) | null = null;

    // Den online cua tung may giam dinh
    presenceCleanup: (() => void) | null = null;

    // Firebase database reference
    db: Database;

    // Round constants
    fistRound: number | string;
    breakRound: number | string;
    secondRound: number | string;
    breakExtraRound: number | string;
    extraRound: number | string;

    // Color constants
    greenColor: string;
    yellowColor: string;
    redColor: string;
    grayColor: string;
    whiteColor: string;
    blackColor: string;
    orangeColor: string;
    bodyBgColor: string;
    silverColor: string;

    // Timer related
    timeScore: number;
    numReferee: number;
    timerCoundown: number | undefined;
    timer: ReturnType<typeof setInterval> | false | undefined;
    effectTimer: ReturnType<typeof setInterval> | undefined;
    scoreTimer: ReturnType<typeof setInterval> | undefined;
    isTimerRunning: boolean;
    /**
     * Cửa sổ chấm điểm của phiên hiện tại — luật nằm trong
     * services/combatScoreSession.ts để màn này và bộ test e2e dùng CHUNG.
     */
    scoreSession: CombatScoreSession;
    isHumanPauseTimer: boolean;

    // Time settings
    timeBreak: number = 0;
    timeExtra: number = 0;
    timeExtraBreak: number = 0;

    // Match related
    round: number | string;
    matchNoCurrent: number | undefined;
    matchNoCurrentIndex: number | undefined;
    combatObj: CombatMatch[] | null;
    settingObj: TournamentSetting | null;
    refereeObj: RefereeScore[] | null;
    lastMatchObj: { no: number } | null;
    match: CombatMatch | null;
    temporaryWin: string | null;

    // Tournament related
    tournamentObj: Tournament[] | null = null;
    tournaments: TournamentInfo[] = [];
    combatArenaNoIndex: number;
    tournamentNoIndex: TournamentId;
    arenaNo: string = 'A';

    // Fighter country
    countryRed: string;
    countryBlue: string;

    // Display time
    minutes: string = "00";
    seconds: string = "00";

    // Default objects
    combatConst: CombatConstType;
    matchObj: MatchObjType;

    // Confirm callback
    confirmCallback: (() => void) | null = null;

    // Leg strike images
    legStrikeWhite: string;
    legStrikeBlack: string;

    constructor(props: GiamSatDoiKhangProps) {
        super(props);
        document.title = 'Giám Sát Đối Kháng';

        this.db = database;

        // Load leg strike images
        this.legStrikeWhite = require('../assets/img/donchan_white.png');
        this.legStrikeBlack = require('../assets/img/donchan_black.png');

        // Initialize state
        this.state = {
            data: [],
            isShowFiveReferee: false,
            isPrioritizeUnitName: false,
            showCodeBoard: false,
            showModalChooseMatch: false,
            matchChooseValue: '',
            showModalConfirm: false,
            confirmTitle: '',
            confirmBody: '',
            confirmWinnerColor: null,
            showModalShortcut: false,
            showQuickMenu: false,
            showModalFighterInfo: false,
            tournamentName: '',
            arenaName: '',
            matchNo: 0,
            matchType: '',
            matchCategory: '',
            matchTime: '00:00',
            matchRound: '',
            redFighterName: '',
            redCode: '',
            redScore: 0,
            blueFighterName: '',
            blueCode: '',
            blueScore: 0,
            showMatchPrev: true,
            showMatchNext: true,
            iconWinRed: false,
            iconWinBlue: false,
            timerBgColor: this.silverColor,
            redScoreBgColor: CORNER_RED,
            redScoreColor: 'white',
            blueScoreBgColor: CORNER_BLUE,
            blueScoreColor: 'white',
            refereeScores: Array(5).fill({ redScore: 0, blueScore: 0, redBg: '', redColor: CORNER_RED, blueBg: '', blueColor: CORNER_BLUE }),
            onlineSlots: new Set<string>(),
            remindRed: 0,
            warningRed: 0,
            medicalRed: 0,
            fallRed: 0,
            boundRed: 0,
            remindBlue: 0,
            warningBlue: 0,
            medicalBlue: 0,
            fallBlue: 0,
            boundBlue: 0,
            redLegStrikeSrc: this.legStrikeBlack,
            blueLegStrikeSrc: this.legStrikeBlack,
            redLegStrikeActive: false,
            blueLegStrikeActive: false,
            showRedFlag: false,
            showBlueFlag: false,
            showRedCaution: false,
            showBlueCaution: false,
            showInternetStatus: false,
            showHelpModal: false,
            // Offline mode
            isOffline: !isOnline(),
            pendingWritesCount: getPendingWritesCount(),
        };

        // Use constants instead of hardcoded values
        this.fistRound = ROUNDS.FIRST;
        this.breakRound = ROUNDS.BREAK;
        this.secondRound = ROUNDS.SECOND;
        this.breakExtraRound = ROUNDS.BREAK_EXTRA;
        this.extraRound = ROUNDS.EXTRA;

        // Colors from constants
        this.greenColor = '#15803d';   // green-700, dam hon COLORS.GREEN cho du tuong phan
        this.yellowColor = COLORS.YELLOW;
        this.redColor = '#c0392b';     // Pomegranate, dam hon COLORS.RED cho du tuong phan
        this.grayColor = COLORS.GRAY;
        this.whiteColor = COLORS.WHITE;
        this.blackColor = COLORS.BLACK;
        this.orangeColor = COLORS.ORANGE;
        this.bodyBgColor = COLORS.BODY_BG;
        this.silverColor = '#94a3b8';  // slate-400, dam hon COLORS.SILVER cho du tuong phan

        this.timeScore = TIME_SCORE;
        this.numReferee = REFEREE_COUNT.DEFAULT;

        this.timerCoundown = undefined;
        this.round = this.fistRound;
        this.matchNoCurrent = undefined;
        this.matchNoCurrentIndex = undefined;
        this.combatObj = null;
        this.settingObj = null;
        this.refereeObj = null;
        this.lastMatchObj = null;
        this.match = null;
        this.timer = undefined;
        this.effectTimer = undefined;
        this.scoreTimer = undefined;
        this.isTimerRunning = false;
        this.scoreSession = new CombatScoreSession(this.timeScore);
        this.temporaryWin = null;
        this.countryRed = "red";
        this.countryBlue = "blue";
        this.combatArenaNoIndex = 0;
        this.tournamentNoIndex = '0';
        this.isHumanPauseTimer = false;

        // Use constants for default objects
        this.combatConst = JSON.parse(JSON.stringify(DEFAULT_COMBAT_CONST));
        this.matchObj = JSON.parse(JSON.stringify(DEFAULT_MATCH_OBJ));
    }

    componentDidMount(): void {
        document.addEventListener("keydown", this._handleKeyDown);
        
        // Subscribe to network status changes for offline mode
        this.networkCleanup = onNetworkChange((online) => {
            this.setState({ 
                isOffline: !online,
                pendingWritesCount: getPendingWritesCount()
            });
            
            if (online) {
                // Khi có mạng lại, sync pending writes
                const pendingCount = getPendingWritesCount();
                if (pendingCount > 0) {
                    console.log(`[Offline] Online lại, syncing ${pendingCount} pending writes...`);
                    syncPendingWrites(this.db).then(({ success, failed }) => {
                        if (success > 0) {
                            console.log(`[Offline] Đã đồng bộ ${success} thay đổi`);
                        }
                        if (failed > 0) {
                            console.warn(`[Offline] ${failed} thay đổi không đồng bộ được`);
                        }
                        this.setState({ pendingWritesCount: getPendingWritesCount() });
                    });
                }
            }
        });

        // Giai va san da duoc cong RequestAccessPanel quyet dinh xong — vao thang,
        // khong hoi mat khau, khong hien modal chon san lan nao nua.
        const { access } = this.props;
        this.tournamentNoIndex = access.tournament.id;
        this.combatArenaNoIndex = access.arenaIndex;
        this.arenaNo = access.arenaIndex === 0 ? 'A' : 'B';

        // Den xanh tren tung o giam dinh. Nguoi truc phai thay NGAY bàn nào
        // chua ai cam may, chu khong phai doan qua viec "o do khong len diem"
        // — im lang thi khong phan biet duoc "chua vao" voi "vao roi ma khong
        // bam". Bang ma cung co den nay nhung no nam trong modal, ma giua tran
        // thi khong ai mo modal ra xem.
        this.presenceCleanup = subscribeSlotPresence((slots) => this.setState({ onlineSlots: slots }));

        this.main();
    }

    componentWillUnmount(): void {
        // Cleanup event listeners
        document.removeEventListener("keydown", this._handleKeyDown);

        // Cleanup timers
        if (this.timer) {
            clearInterval(this.timer);
        }
        if (this.effectTimer) {
            clearInterval(this.effectTimer);
        }
        if (this.scoreTimer) {
            clearInterval(this.scoreTimer);
        }

        // Cleanup Firebase listeners
        this.firebaseListeners.forEach(listenerRef => {
            off(listenerRef);
        });
        this.firebaseListeners = [];

        // Cleanup score listener
        if (this.scoreCleanup) {
            this.scoreCleanup();
        }
        
        // Cleanup network listener
        if (this.networkCleanup) {
            this.networkCleanup();
        }

        // Cleanup presence listener
        if (this.presenceCleanup) {
            this.presenceCleanup();
        }
    }

    main(): void {
        // San da co san tu phan cong — chi con doc thiet dat roi vao thang tran
        this.showTournamentInfo();
    }

    /**
     * Load data từ cache khi offline
     */
    tryLoadFromCache = (): void => {
        const cached = getCachedCombatArena(this.tournamentNoIndex, this.combatArenaNoIndex);
        if (cached) {
            console.log('[Offline] Loading from cache...');
            
            this.combatObj = cached.combat;
            this.settingObj = cached.settings;
            this.matchNoCurrent = cached.lastMatch || 1;
            this.matchNoCurrentIndex = this.matchNoCurrent - 1;
            
            if (this.combatObj) {
                this.match = this.combatObj[this.matchNoCurrentIndex];
            }
            if (this.refereeObj == null) {
                this.refereeObj = JSON.parse(JSON.stringify(this.combatConst.referee));
            }
            
            this.showValue();
            console.log('[Offline] Loaded match', this.matchNoCurrent, 'from cache');
        } else {
            console.warn('[Offline] No cache available');
        }
    }

    showTournamentInfo = (): void => {
        get(child(ref(this.db), 'tournament/' + this.tournamentNoIndex + '/combatArena/' + this.combatArenaNoIndex + '/combatArenaName')).then((snapshot) => {
            this.setState({ arenaName: snapshot.val() || '' });
        });
        get(child(ref(this.db), 'tournament/' + this.tournamentNoIndex + '/setting')).then((snapshot) => {
            this.settingObj = snapshot.val();
            if (!this.settingObj) return;

            this.setState({ tournamentName: displayTournamentName(this.settingObj, 'combat') });
            this.timerCoundown = this.settingObj.combat.timeRound;
            this.timeBreak = this.settingObj.combat.timeBreak;
            this.timeExtra = this.settingObj.combat.timeExtra;
            this.timeExtraBreak = this.settingObj.combat.timeExtraBreak;
            
            if (this.settingObj.combat.isShowCountryFlag === true) {
                this.setState({ showRedFlag: true, showBlueFlag: true });
            }
            if (this.settingObj.combat.isShowCautionBox === true) {
                this.setState({ showRedCaution: true, showBlueCaution: true });
            }
            this.numReferee = this.settingObj.combat.isShowFiveReferee === true ? REFEREE_COUNT.FIVE : REFEREE_COUNT.DEFAULT;
            this.setState({ 
                isShowFiveReferee: this.settingObj.combat.isShowFiveReferee || false,
                isPrioritizeUnitName: this.settingObj.combat.isPrioritizeUnitName || false
            });

            this.startEffectTimer();

            // Store Firebase listener references for cleanup
            const combatRef = ref(this.db, 'tournament/' + this.tournamentNoIndex + '/combat');
            this.firebaseListeners.push(combatRef);
            onValue(combatRef, (snapshot) => {
                this.combatObj = snapshot.val();
                
                // Cache data for offline mode
                if (this.combatObj) {
                    cacheCombatArena(this.tournamentNoIndex, this.combatArenaNoIndex, {
                        combat: this.combatObj,
                        settings: this.settingObj,
                        arenaName: this.state.arenaName
                    });
                }
                
                if (this.lastMatchObj == null) {
                    this.matchNoCurrent = this.combatConst.lastMatch.no;
                    this.matchNoCurrentIndex = this.matchNoCurrent - 1;
                }
                
                // Luôn update this.match từ combatObj để nhận realtime updates
                if (this.combatObj && this.matchNoCurrentIndex !== undefined) {
                    this.match = this.combatObj[this.matchNoCurrentIndex];
                }
                
                if (this.refereeObj == null) {
                    // Deep copy để tránh reference mutation
                    this.refereeObj = JSON.parse(JSON.stringify(this.combatConst.referee));
                }
                this.showValue();
            }, (error) => {
                // Firebase error - có thể do mất mạng
                console.warn('[Offline] Firebase error, trying cache:', error);
                this.tryLoadFromCache();
            });

            const lastMatchRef = ref(this.db, 'tournament/' + this.tournamentNoIndex + '/combatArena/' + this.combatArenaNoIndex + '/lastMatch');
            this.firebaseListeners.push(lastMatchRef);
            onValue(lastMatchRef, (snapshot) => {
                this.lastMatchObj = snapshot.val();
                if (this.lastMatchObj) {
                    this.matchNoCurrent = this.lastMatchObj.no;
                    this.matchNoCurrentIndex = this.matchNoCurrent - 1;
                    if (this.combatObj) {
                        this.match = this.combatObj[this.matchNoCurrentIndex];
                    }
                    
                    // Update cache with lastMatch
                    cacheCombatArena(this.tournamentNoIndex, this.combatArenaNoIndex, {
                        lastMatch: this.matchNoCurrent
                    });
                }
                this.showValue();
            });

            // Subscribe to score updates from Firebase
            this.scoreCleanup = subscribeScoreForGiamSat(
                {
                    db: this.db,
                    tournamentNoIndex: this.tournamentNoIndex,
                    combatArenaNoIndex: this.combatArenaNoIndex,
                    arena: this.combatArenaNoIndex === 0 ? 'A' : 'B'
                },
                this.numReferee,
                (refereeIndex: number, redScore: number, blueScore: number) => {
                    // Initialize refereeObj if not exists
                    if (!this.refereeObj) {
                        this.refereeObj = JSON.parse(JSON.stringify(this.combatConst.referee));
                    }
                    // Update referee object when receiving score
                    if (this.refereeObj[refereeIndex]) {
                        // Firebase gửi cả 2 giá trị (bao gồm reset về 0)
                        this.refereeObj[refereeIndex].redScore = redScore;
                        this.refereeObj[refereeIndex].blueScore = blueScore;
                        // Kiểm tra ngay lập tức khi nhận điểm từ giám định (không chờ poll 1s)
                        this.onRefereeScored();
                        this.showValue();
                    }
                }
            );

            //Kiểm tra kết nối internet
            const connectedRef = ref(this.db, '.info/connected');
            this.firebaseListeners.push(connectedRef);
            onValue(connectedRef, (snapshot) => {
                this.setState({ showInternetStatus: !snapshot.val() });
            });
        });
    }


    _handleKeyDown = (e: KeyboardEvent): void => {
        // ESC - Đóng modal đang mở
        if (e.which === 27) {
            const { showCodeBoard, showModalChooseMatch, showModalConfirm, showHelpModal, showModalFighterInfo } = this.state;
            if (showCodeBoard) {
                this.setState({ showCodeBoard: false });
            } else if (showModalChooseMatch) {
                this.setState({ showModalChooseMatch: false });
            } else if (showModalConfirm) {
                this.setState({ showModalConfirm: false, confirmWinnerColor: null });
            } else if (showModalFighterInfo) {
                this.setState({ showModalFighterInfo: false });
            } else if (showHelpModal) {
                this.setState({ showHelpModal: false });
            }
            return;
        }
        //Space
        if (e.which === 32) {
            this.startTimer();
        }
        //Left arrow
        if (e.which === 37) {
            this.redSubtraction();
        }
        //Up arrow
        if (e.which === 38) {
            this.redAddition();
        }
        //Right arrow
        if (e.which === 39) {
            this.blueAddition();
        }
        //Down arrow
        if (e.which === 40) {
            this.blueSubtraction();
        }
        //D
        if (e.which === 68) {
            this.redWin();
        }
        //X
        if (e.which === 88) {
            this.blueWin();
        }
        //C
        if (e.which === 67) {
            this.chooseMatch();
        }
        //T
        if (e.which === 84) {
            this.prevMatch();
        }
        //R - Reset timer
        if (e.which === 82) {
            this.resetTimer();
        }
        //I - Mở modal thông tin VĐV
        if (e.which === 73) {
            this.setState({ showModalFighterInfo: true });
        }
    }

    formatRoundDisplay = (round: string | number): string => {
        if (round === 1) return 'Hiệp 1';
        if (round === 2) return 'Hiệp 2';
        if (round === 'break') return 'Nghỉ';
        if (round === 'break_extra') return 'Nghỉ';
        if (round === 'extra') return 'Hiệp phụ';
        return String(round);
    }

    showValue(): void {
        // Early return if match data not loaded
        if (!this.match) {
            return;
        }


        //Khung thông tin về trận đấu
        const newState: Partial<GiamSatDoiKhangState> = {};

        newState.matchNo = this.match.match.no;
        newState.matchType = this.match.match.type;
        newState.matchCategory = this.match.match.category;

        //Khung thời gian
        if (this.timerCoundown === undefined || this.timerCoundown < 0) {
            this.minutes = "00";
            this.seconds = "00";
            newState.timerBgColor = this.redColor;
        } else {
            const minutes = Math.floor(this.timerCoundown / 60);
            const seconds = Math.floor(this.timerCoundown - (minutes * 60));
            this.minutes = minutes < 10 ? "0" + minutes : "" + minutes;
            this.seconds = seconds < 10 ? "0" + seconds : "" + seconds;
        }
        newState.matchTime = this.minutes + ":" + this.seconds;

        if (this.timerCoundown !== undefined && this.timerCoundown > 0) {
            const isMainRound = this.round === this.fistRound || this.round === this.secondRound || this.round === this.extraRound;
            const isBreakRound = this.round === this.breakRound || this.round === this.breakExtraRound;

            if (this.isTimerRunning) {
                //Đổi màu trạng thái running cho đồng hồ đang chạy
                if (isMainRound) {
                    newState.timerBgColor = this.greenColor;
                } else if (isBreakRound) {
                    newState.timerBgColor = this.orangeColor;
                }
            } else {
                //Đổi màu trạng thái dừng cho đồng hồ
                if (isMainRound) {
                    if (this.round === this.fistRound && this.settingObj && this.timerCoundown === this.settingObj.combat.timeRound) {
                        newState.timerBgColor = this.silverColor;
                    } else {
                        newState.timerBgColor = this.yellowColor;
                    }
                } else if (isBreakRound) {
                    newState.timerBgColor = this.yellowColor;
                }
            }
        }
        newState.matchRound = this.formatRoundDisplay(this.round);
        //Khung cúp cho người chiến thắng
        if (this.match.match.win === "red") {
            newState.iconWinRed = true;
            newState.iconWinBlue = false;
        } else if (this.match.match.win === "blue") {
            newState.iconWinBlue = true;
            newState.iconWinRed = false;
        } else {
            newState.iconWinRed = false;
            newState.iconWinBlue = false;
        }

        //Khung thông tin vận động viên
        const redFighter = this.match.fighters.redFighter;
        const blueFighter = this.match.fighters.blueFighter;

        newState.redFighterName = convertWinLoseFormat(redFighter.name);
        newState.redCode = redFighter.code;
        this.countryRed = redFighter.country !== "" ? redFighter.country : "red";
        newState.redScore = redFighter.score;

        newState.blueFighterName = convertWinLoseFormat(blueFighter.name);
        newState.blueCode = blueFighter.code;
        newState.blueScore = blueFighter.score;
        this.countryBlue = blueFighter.country !== "" ? blueFighter.country : "blue";

        //Khung chuyển trận đấu
        //Xóa nút next và Prev nếu gặp biên
        if (this.matchNoCurrent === 1) {
            newState.showMatchPrev = false;
            newState.showMatchNext = true;
        } else if (this.combatObj && this.matchNoCurrent === this.combatObj.length) {
            newState.showMatchPrev = true;
            newState.showMatchNext = false;
        } else {
            newState.showMatchPrev = true;
            newState.showMatchNext = true;
        }

        //Khung các giám định - Hiện điểm các giám định
        if (this.refereeObj && this.combatObj && this.matchNoCurrentIndex !== undefined) {
            // Use smartSet for offline support
            smartSet(this.db, 'tournament/' + this.tournamentNoIndex + '/combat/' + this.matchNoCurrentIndex, this.combatObj[this.matchNoCurrentIndex]);

            const refereeScores = [];
            for (let i = 0; i < this.numReferee; i++) {
                const refereeData = this.refereeObj[i];
                if (refereeData) {
                    refereeScores.push({
                        redScore: refereeData.redScore,
                        blueScore: refereeData.blueScore,
                        redBg: refereeData.redScore !== 0 ? CORNER_RED : '',
                        redColor: refereeData.redScore !== 0 ? 'white' : CORNER_RED,
                        blueBg: refereeData.blueScore !== 0 ? CORNER_BLUE : '',
                        blueColor: refereeData.blueScore !== 0 ? 'white' : CORNER_BLUE,
                    });
                }
            }
            newState.refereeScores = refereeScores;
        }

        //caution area
        const redCaution = redFighter.caution;
        const blueCaution = blueFighter.caution;

        newState.remindRed = redCaution.remind;
        newState.warningRed = redCaution.warning;
        newState.medicalRed = redCaution.medical;
        newState.fallRed = redCaution.fall;
        newState.boundRed = redCaution.bound;

        newState.remindBlue = blueCaution.remind;
        newState.warningBlue = blueCaution.warning;
        newState.medicalBlue = blueCaution.medical;
        newState.fallBlue = blueCaution.fall;
        newState.boundBlue = blueCaution.bound;

        // Leg strike icons
        newState.redLegStrikeSrc = redFighter.legStrike ? this.legStrikeWhite : this.legStrikeBlack;
        newState.blueLegStrikeSrc = blueFighter.legStrike ? this.legStrikeWhite : this.legStrikeBlack;
        newState.redLegStrikeActive = redFighter.legStrike || false;
        newState.blueLegStrikeActive = blueFighter.legStrike || false;

        this.setState(newState as GiamSatDoiKhangState);

    }

    /** Context dùng cho combatWriteService — giải + sân hiện tại */
    private get writeCtx(): CombatWriteContext {
        return {
            db: this.db,
            tournamentIndex: this.tournamentNoIndex,
            arenaIndex: this.combatArenaNoIndex,
        };
    }

    saveMatch(): void {
        if (this.match && this.matchNoCurrentIndex !== undefined) {
            saveMatchData(this.writeCtx, this.matchNoCurrentIndex, this.match);
        }
    }

    //Gõ số để đi đến trận đấu
    chooseMatch = (): void => {

        const matchChooseStr = this.state.matchChooseValue;
        const matchChoose = parseInt(matchChooseStr, 10);

        if (matchChooseStr != null && matchChooseStr !== "") {
            if (this.combatObj && (matchChoose < 1 || matchChoose > this.combatObj.length)) {
                toast.error("Vui lòng nhập số thứ tự trận đấu lớn hơn 1!");
                return;
            }
            this.setState({ showModalChooseMatch: false, matchChooseValue: '' });
            this.matchNoCurrent = matchChoose;
            this.restoreMatch();
        }
    }

    nextMatch = (): void => {
        if (this.timer === undefined || this.timer === false) {
            if (this.matchNoCurrent !== undefined) {
                this.matchNoCurrent++;
                this.restoreMatch();
            }
        } else {
            this.confirmCallback = () => {
                if (this.matchNoCurrent !== undefined) {
                    this.matchNoCurrent++;
                    this.restoreMatch();
                    this.setState({ showModalConfirm: false });
                }
            };
            this.setState({
                showModalConfirm: true,
                confirmTitle: "Xác nhận",
                confirmBody: "Bạn muốn dừng trận đấu và đến trận đấu kế tiếp?"
            });
        }
    }

    prevMatch = (): void => {
        if (this.timer === undefined || this.timer === false) {
            if (this.matchNoCurrent !== undefined) {
                this.matchNoCurrent--;
                this.restoreMatch();
            }
        } else {
            this.confirmCallback = () => {
                if (this.matchNoCurrent !== undefined) {
                    this.matchNoCurrent--;
                    this.restoreMatch();
                    this.setState({ showModalConfirm: false });
                }
            };
            this.setState({
                showModalConfirm: true,
                confirmTitle: "Xác nhận",
                confirmBody: "Bạn muốn dừng trận đấu và về trận đấu trước đó?"
            });
        }
    }

    restoreMatch(): void {
        this.setState({
            redScoreBgColor: CORNER_RED,
            redScoreColor: this.whiteColor,
            blueScoreBgColor: CORNER_BLUE,
            blueScoreColor: this.whiteColor,
        });
        this.stopTimer();
        this.round = this.fistRound;
        if (this.settingObj) {
            this.timerCoundown = this.settingObj.combat.timeRound;
        }
        this.isTimerRunning = false;
        this.setState({ timerBgColor: this.silverColor });
        if (this.timerCoundown !== undefined) {
            const minutes = Math.floor(this.timerCoundown / 60);
            const seconds = Math.floor(this.timerCoundown - (minutes * 60));
            this.minutes = minutes < 10 ? "0" + minutes : String(minutes);
            this.seconds = seconds < 10 ? "0" + seconds : String(seconds);
        }
        
        this.setState({
            matchTime: this.minutes + ":" + this.seconds,
            matchRound: this.formatRoundDisplay(this.round)
        });
        
        // Update lastMatch - use smartSet for offline support
        if (this.matchNoCurrent !== undefined) {
            setLastMatch(this.writeCtx, this.matchNoCurrent);
            
            // Update local cache immediately
            cacheCombatArena(this.tournamentNoIndex, this.combatArenaNoIndex, {
                lastMatch: this.matchNoCurrent
            });
            
            // Update local match data from cache if offline
            if (this.state.isOffline && this.combatObj) {
                this.matchNoCurrentIndex = this.matchNoCurrent - 1;
                this.match = this.combatObj[this.matchNoCurrentIndex];
                this.showValue();
            }
        }
        
        const referees: RefereeScore[] = [];
        if (this.refereeObj) {
            for (let i = 0; i < this.numReferee; i++) {
                this.refereeObj[i] = { blueScore: 0, redScore: 0 };
                referees.push(this.refereeObj[i]);
            }
        }
        resetRefereeScores(this.writeCtx, referees);
    }


    redWin = (): void => {
        if (!this.match || !this.combatObj || this.matchNoCurrent === undefined) return;

        if (!canRescoreMatch(this.combatObj, this.matchNoCurrent)) {
            toast.error("Bạn không thể chấm lại trận đấu này!");
            return;
        }

        this.temporaryWin = "red";

        this.confirmCallback = () => {
            if (this.temporaryWin === "red" && this.match && this.matchNoCurrentIndex !== undefined) {
                this.stopTimer();
                this.replaceFighter("red");
                setTimeout(() => {
                    if (this.match && this.matchNoCurrentIndex !== undefined) {
                        this.match.match.win = "red";
                        saveMatchWin(this.writeCtx, this.matchNoCurrentIndex, "red");
                        this.setState({
                            iconWinRed: true,
                            iconWinBlue: false,
                            redScoreBgColor: CORNER_RED,
                            redScoreColor: this.whiteColor,
                            blueScoreBgColor: CORNER_BLUE,
                            blueScoreColor: this.whiteColor,
                        });
                    }
                }, 1000);
                this.setState({ showModalConfirm: false, confirmWinnerColor: null });
            }
        };

        this.setState({
            showModalConfirm: true,
            confirmTitle: "<i class='fa-solid fa-clipboard-check'></i> Xác nhận kết quả <b>THẮNG</b>",
            confirmBody: `<h3 style='color: ${CORNER_RED}'><i class='fa-solid fa-hand-back-fist'></i> ` + convertWinLoseFormat(this.match.fighters.redFighter.name) + `</h3><h3 style='color: ${CORNER_RED}'>` + this.match.fighters.redFighter.code + "</h3>",
            confirmWinnerColor: 'red'
        });
    }

    blueWin = (): void => {
        if (!this.match || !this.combatObj || this.matchNoCurrent === undefined) return;

        if (!canRescoreMatch(this.combatObj, this.matchNoCurrent)) {
            toast.error("Bạn không thể chấm lại trận đấu này!");
            return;
        }

        this.temporaryWin = "blue";

        this.confirmCallback = () => {
            if (this.temporaryWin === "blue" && this.match && this.matchNoCurrentIndex !== undefined) {
                this.stopTimer();
                this.replaceFighter("blue");
                setTimeout(() => {
                    if (this.match && this.matchNoCurrentIndex !== undefined) {
                        this.match.match.win = "blue";
                        saveMatchWin(this.writeCtx, this.matchNoCurrentIndex, "blue");
                        this.setState({
                            iconWinBlue: true,
                            iconWinRed: false,
                            redScoreBgColor: CORNER_RED,
                            redScoreColor: this.whiteColor,
                            blueScoreBgColor: CORNER_BLUE,
                            blueScoreColor: this.whiteColor,
                        });
                    }
                }, 1000);
                this.setState({ showModalConfirm: false, confirmWinnerColor: null });
            }
        };

        this.setState({
            showModalConfirm: true,
            confirmTitle: "<i class='fa-solid fa-clipboard-check'></i> Xác nhận kết quả <b>THẮNG</b>",
            confirmBody: `<h3 style='color: ${CORNER_BLUE}'><i class='fa-solid fa-hand-back-fist'></i> ` + convertWinLoseFormat(this.match.fighters.blueFighter.name) + `</h3><h3 style='color: ${CORNER_BLUE}'>` + this.match.fighters.blueFighter.code + "</h3>",
            confirmWinnerColor: 'blue'
        });
    }

    redAddition = (): void => {
        if (this.match) {
            this.match.fighters.redFighter.score++;
            this.saveMatch();
        }
    }

    blueAddition = (): void => {
        if (this.match) {
            this.match.fighters.blueFighter.score++;
            this.saveMatch();
        }
    }

    redSubtraction = (): void => {
        if (this.match) {
            this.match.fighters.redFighter.score--;
            this.saveMatch();
        }
    }

    blueSubtraction = (): void => {
        if (this.match) {
            this.match.fighters.blueFighter.score--;
            this.saveMatch();
        }
    }

    remindRedDecrease = (): void => {
        if (this.match && this.match.fighters.redFighter.caution.remind > 0) {
            this.match.fighters.redFighter.caution.remind--;
        }
        this.saveMatch();
    }
    remindRedIncrease = (): void => {
        if (this.match && this.match.fighters.redFighter.caution.remind < 3) {
            this.match.fighters.redFighter.caution.remind++;
        }
        this.saveMatch();
    }
    warningRedDecrease = (): void => {
        if (this.match && this.match.fighters.redFighter.caution.warning > 0) {
            this.match.fighters.redFighter.caution.warning--;
            this.match.fighters.redFighter.score = this.match.fighters.redFighter.score + 2;
        }
        this.saveMatch();
    }
    warningRedIncrease = (): void => {
        if (this.match) {
            this.match.fighters.redFighter.caution.warning++;
            this.match.fighters.redFighter.caution.remind = 0;
            this.match.fighters.redFighter.score = this.match.fighters.redFighter.score - 2;
        }
        this.saveMatch();
    }
    medicalRedDecrease = (): void => {
        if (this.match && this.match.fighters.redFighter.caution.medical > 0) {
            this.match.fighters.redFighter.caution.medical--;
        }
        this.saveMatch();
    }
    medicalRedIncrease = (): void => {
        if (this.match) {
            this.match.fighters.redFighter.caution.medical++;
        }
        this.saveMatch();
    }
    fallRedDecrease = (): void => {
        if (this.match && this.match.fighters.redFighter.caution.fall > 0) {
            this.match.fighters.redFighter.caution.fall--;
            this.match.fighters.blueFighter.score--;
        }
        this.saveMatch();
    }
    fallRedIncrease = (): void => {
        if (this.match) {
            this.match.fighters.redFighter.caution.fall++;
            this.match.fighters.blueFighter.score++;
        }
        this.saveMatch();
    }
    boundRedDecrease = (): void => {
        if (this.match && this.match.fighters.redFighter.caution.bound > 0) {
            this.match.fighters.redFighter.caution.bound--;
            this.match.fighters.redFighter.score++;
        }
        this.saveMatch();
    }
    boundRedIncrease = (): void => {
        if (this.match) {
            this.match.fighters.redFighter.caution.bound++;
            this.match.fighters.redFighter.score--;
        }
        this.saveMatch();
    }

    remindBlueDecrease = (): void => {
        if (this.match && this.match.fighters.blueFighter.caution.remind > 0) {
            this.match.fighters.blueFighter.caution.remind--;
        }
        this.saveMatch();
    }
    remindBlueIncrease = (): void => {
        if (this.match && this.match.fighters.blueFighter.caution.remind < 3) {
            this.match.fighters.blueFighter.caution.remind++;
        }
        this.saveMatch();
    }
    warningBlueDecrease = (): void => {
        if (this.match && this.match.fighters.blueFighter.caution.warning > 0) {
            this.match.fighters.blueFighter.caution.warning--;
            this.match.fighters.blueFighter.score = this.match.fighters.blueFighter.score + 2;
        }
        this.saveMatch();
    }
    warningBlueIncrease = (): void => {
        if (this.match) {
            this.match.fighters.blueFighter.caution.warning++;
            this.match.fighters.blueFighter.caution.remind = 0;
            this.match.fighters.blueFighter.score = this.match.fighters.blueFighter.score - 2;
        }
        this.saveMatch();
    }
    medicalBlueDecrease = (): void => {
        if (this.match && this.match.fighters.blueFighter.caution.medical > 0) {
            this.match.fighters.blueFighter.caution.medical--;
        }
        this.saveMatch();
    }
    medicalBlueIncrease = (): void => {
        if (this.match) {
            this.match.fighters.blueFighter.caution.medical++;
        }
        this.saveMatch();
    }
    fallBlueDecrease = (): void => {
        if (this.match && this.match.fighters.blueFighter.caution.fall > 0) {
            this.match.fighters.blueFighter.caution.fall--;
            this.match.fighters.redFighter.score--;
        }
        this.saveMatch();
    }
    fallBlueIncrease = (): void => {
        if (this.match) {
            this.match.fighters.blueFighter.caution.fall++;
            this.match.fighters.redFighter.score++;
        }
        this.saveMatch();
    }
    boundBlueDecrease = (): void => {
        if (this.match && this.match.fighters.blueFighter.caution.bound > 0) {
            this.match.fighters.blueFighter.caution.bound--;
            this.match.fighters.blueFighter.score++;
        }
        this.saveMatch();
    }
    boundBlueIncrease = (): void => {
        if (this.match) {
            this.match.fighters.blueFighter.caution.bound++;
            this.match.fighters.blueFighter.score--;
        }
        this.saveMatch();
    }
    legStirkeRed = (): void => {
        if (this.match) {
            this.match.fighters.redFighter.legStrike = !this.match.fighters.redFighter.legStrike;
            this.saveMatch();
        }
    }
    legStirkeBlue = (): void => {
        if (this.match) {
            this.match.fighters.blueFighter.legStrike = !this.match.fighters.blueFighter.legStrike;
            this.saveMatch();
        }
    }

    //Hàm dùng để thay thế những trận đấu có ký hiệu W. và L. trong giải đấu
    replaceFighter(winColor: string): void {
        if (!this.match || !this.combatObj || this.matchNoCurrent === undefined) return;
        replaceFighterWrite(this.writeCtx, this.combatObj, this.matchNoCurrent, this.match, winColor);
    }

    /**
     * Chốt phiên chấm: cộng mode điểm của các giám định vào trận, xoá bảng
     * giám định và mở lại cửa sổ cho phiên sau.
     */
    closeScoreSession(): void {
        if (!this.refereeObj || !this.match || this.matchNoCurrentIndex === undefined) return;

        //Tổng kết và tính điểm + reset Giám định
        commitRefereeScores(
            this.writeCtx,
            this.matchNoCurrentIndex,
            this.match,
            this.refereeObj,
            this.numReferee
        );
        this.refereeObj = zeroRefereeScores(this.numReferee);
        this.scoreSession.reset();
        // Force UI update
        this.showValue();
    }

    /**
     * Một giám định vừa gửi điểm lên.
     *
     * CHỈ chốt khi đã đủ >50% giám định, và mở cửa sổ đếm giờ nếu đây là
     * người đầu tiên của phiên. Tuyệt đối không rút ngắn cửa sổ ở đây:
     * `onValue` của node `referee` bắn ra MỘT callback cho MỖI ô giám định
     * (node có 5 ô), nên một người bấm là hàm này chạy 5 lần liên tiếp trong
     * cùng một tick mạng. Bản cũ đếm ngược ngay trong callback nên cả cửa sổ
     * bị đốt sạch trong đúng nhịp mạng đó: phiên chấm đóng lại trước khi giám
     * định thứ hai kịp bấm, `referee/{i}/redScore` trên Firebase vừa lên 1 đã
     * bị ghi về 0, và điểm trận không bao giờ nhảy — kể cả khi đủ 3 giám định.
     */
    onRefereeScored(): void {
        if (!this.refereeObj || !this.match || this.matchNoCurrentIndex === undefined) return;

        //Đủ quá bán là chốt ngay, không chờ hết giờ
        if (this.scoreSession.onRefereeScored(this.refereeObj, this.numReferee)) {
            this.closeScoreSession();
        }
    }

    /**
     * Nhịp kiểm tra cửa sổ chấm điểm.
     *
     * Hết giờ mà chưa đủ quorum thì bỏ phiên: mode của bảng lúc đó gần như
     * luôn là 0 nên thực tế là không cộng điểm nào.
     */
    makeScoreTimer(): void {
        if (!this.refereeObj || !this.match || this.matchNoCurrentIndex === undefined) return;

        if (this.scoreSession.tick(this.refereeObj, this.numReferee)) {
            this.closeScoreSession();
        }
    }

    makeTimer(): void {
        if (this.timerCoundown === undefined) return;

        if (this.timerCoundown < 0) {
            //Hiệp 1 kết thúc
            if (this.round === this.fistRound) {
                this.round = this.breakRound;
                this.timerCoundown = this.timeBreak;
                this.setState({ timerBgColor: this.orangeColor });
            }
            //Nghỉ giữa hiệp kết thúc
            else if (this.round === this.breakRound) {
                this.round = this.secondRound;
                if (this.settingObj) {
                    this.timerCoundown = this.settingObj.combat.timeRound;
                }
                this.stopTimer();
                this.setState({ timerBgColor: this.yellowColor });
            }
            //Hiệp 2 kết thúc
            else if (this.round === this.secondRound) {
                //Hết trận
                if (this.match && this.match.fighters.redFighter.score !== this.match.fighters.blueFighter.score) {
                    this.stopTimer();
                    this.setState({ timerBgColor: this.redColor });
                    if (this.match.fighters.redFighter.score > this.match.fighters.blueFighter.score) {
                        this.redWin();
                    } else {
                        this.blueWin();
                    }
                    return;
                } else {
                    //Hiệp phụ khi kết quả hòa
                    this.round = this.breakExtraRound;
                    this.timerCoundown = this.timeExtraBreak;
                    this.setState({ timerBgColor: this.orangeColor });
                }
            }
            //Hết nghỉ hiệp phụ
            else if (this.round === this.breakExtraRound) {
                this.round = this.extraRound;
                this.timerCoundown = this.timeExtra;
                this.stopTimer();
                this.setState({ timerBgColor: this.yellowColor });
            }
            //Hiệp phụ kết thúc - Hết trận
            else if (this.round === this.extraRound) {
                this.stopTimer();
                this.setState({ timerBgColor: this.redColor });
                if (this.match && this.match.fighters.redFighter.score > this.match.fighters.blueFighter.score) {
                    this.redWin();
                } else if (this.match && this.match.fighters.redFighter.score < this.match.fighters.blueFighter.score) {
                    this.blueWin();
                }
                return;
            }
        }

        if (this.timerCoundown === 0) {
            this.setState({ timerBgColor: this.redColor });
            this.minutes = "00";
            this.seconds = "00";
            this.playSound();
        } else if (this.timerCoundown < 0) {
            this.minutes = "00";
            this.seconds = "00";
        } else {
            const minutes = Math.floor(this.timerCoundown / 60);
            const seconds = Math.floor(this.timerCoundown - (minutes * 60));
            this.minutes = minutes < 10 ? "0" + minutes : "" + minutes;
            this.seconds = seconds < 10 ? "0" + seconds : "" + seconds;
        }

        this.setState({
            matchTime: this.minutes + ":" + this.seconds,
            matchRound: this.formatRoundDisplay(this.round)
        });

        this.timerCoundown--;
    }

    startTimer = (): void => {
        if (this.timer) {
            this.stopTimer();
            this.setState({ timerBgColor: this.yellowColor });
            this.isHumanPauseTimer = true; //Trận đấu đang được dừng bằng tay
        } else {
            // Nếu trận đấu đang dừng bằng tay thì không phát tiếng
            if (this.isHumanPauseTimer) {
                this.isHumanPauseTimer = false;
            } else {
                this.playSound();
            }
            setTimeout(() => {
                this.timer = setInterval(() => {
                    this.makeTimer();
                }, 1000);
                this.isTimerRunning = true;
                this.setState({ timerBgColor: this.greenColor });
            }, 0);
        }
    }

    makeEffectTimer(): void {
        if (!this.match) return;

        if (this.match.match.win === "red") {
            this.setState(prevState => ({
                redScoreBgColor: prevState.redScoreBgColor === CORNER_RED ? this.bodyBgColor : CORNER_RED,
                redScoreColor: prevState.redScoreBgColor === CORNER_RED ? CORNER_RED : this.whiteColor,
            }));
        } else if (this.match.match.win === "blue") {
            this.setState(prevState => ({
                blueScoreBgColor: prevState.blueScoreBgColor === CORNER_BLUE ? this.bodyBgColor : CORNER_BLUE,
                blueScoreColor: prevState.blueScoreBgColor === CORNER_BLUE ? CORNER_BLUE : this.whiteColor,
            }));
        }
    }

    startEffectTimer(): void {
        if (!this.effectTimer) {
            this.effectTimer = setInterval(() => {
                this.makeEffectTimer();
            }, 500);
        }
        if (!this.scoreTimer) {
            // Nhịp mịn hơn 1 giây để phiên đóng đúng sát mốc hết cửa sổ;
            // không có phiên nào mở thì `makeScoreTimer` thoát ngay ở dòng đầu
            this.scoreTimer = setInterval(() => {
                this.makeScoreTimer();
            }, SCORE_TICK_MS);
        }
    }

    stopTimer(): void {
        if (this.timer) {
            clearInterval(this.timer);
        }
        this.timer = false;
        this.isTimerRunning = false;
    }

    resetTimer = (): void => {
        // Dừng timer nếu đang chạy
        this.stopTimer();
        // Reset về thời gian hiệp đầu
        if (this.settingObj) {
            this.timerCoundown = this.settingObj.combat.timeRound;
            this.round = this.fistRound;
            this.setState({ 
                timerBgColor: this.silverColor,
                matchRound: this.formatRoundDisplay(this.fistRound)
            });
            this.showValue();
        }
    }

    playSound(): void {
        const soundElement = document.getElementById("sound") as HTMLAudioElement;
        if (!soundElement || !soundElement.paused) {
            return;
        }
        soundElement.currentTime = 0;
        soundElement.play().catch(() => {
            // Silent fail for sound play
        });
    }

    /**
     * Cham lai giai thu. Giai thu co dung 1 tran nen "cham lai giai" =
     * "cham lai tran" — khong phai viet logic reset moi.
     */
    resetDemo = async (): Promise<void> => {
        try {
            const { tournament, arenaIndex } = this.props.access;
            await resetDemoTournament(tournament.id, arenaIndex);
            // Diem, canh cao, co thang deu chay ve qua `onValue` cua `combat`.
            // Chi con dong ho / hiep / bo dem giam dinh la nam trong may nay —
            // dung dung `restoreMatch` cua nut chuyen tran, khong tai lai trang
            this.matchNoCurrent = 1;
            this.restoreMatch();
            toast.success('Đã xoá điểm — chấm cặp mới được rồi.');
        } catch {
            toast.error('Không xoá được điểm cũ.');
        }
    }

    handleConfirmOK = (): void => {
        if (this.confirmCallback) {
            this.confirmCallback();
        }
    }

    /**
     * Mot o giam dinh trong cot giua: ten, den online, va diem do/xanh.
     *
     * `i` la SO HIEN THI (1-based) — index trong `refereeScores` va trong slot
     * la `i - 1`.
     *
     * Den xanh doc tu `presence/giam_dinh`: may giam dinh ghi slot cua no khi
     * vao va Firebase tu xoa khi may rot mang. Vang = chua ai cam may o cho do,
     * nen "bam mai khong len diem" phan biet duoc voi "khong co ai bam".
     */
    renderRefereeCard(i: number): React.ReactNode {
        const { refereeScores, onlineSlots, isShowFiveReferee } = this.state;
        const score = refereeScores[i - 1];
        const isOnline = onlineSlots.has(slotString({
            t: this.tournamentNoIndex,
            kind: 'combat',
            a: this.combatArenaNoIndex,
            r: i - 1,
        }));
        const icon = (
            <i className={`fa-solid ${isOnline ? 'fa-circle-check' : 'fa-triangle-exclamation'}`} aria-hidden="true" />
        );

        return (
            <div key={i} className="bg-white rounded-xl shadow-lg overflow-hidden flex-1 flex flex-col relative">
                {/* Ca thanh doi mau chu khong chi mot cham: nguoi truc phai liec
                    tu xa la biet. Vang chu khong do/xanh duong — hai mau do la
                    mau goc. Kem hinh va chu de khong phai doan theo mau. */}
                <div
                    role="status"
                    id={`referee-online-${i}`}
                    data-online={isOnline}
                    aria-label={isOnline ? `Giám định ${i} đã kết nối` : `Giám định ${i} chưa kết nối`}
                    title={isOnline ? 'Đã kết nối' : 'Chưa kết nối — máy giám định chưa vào hoặc rớt mạng'}
                    className={`flex-shrink-0 px-[0.3vh] py-[0.4vh] text-center font-bold leading-tight
                        whitespace-nowrap transition-colors
                        ${isOnline ? 'bg-emerald-600 text-white' : 'bg-amber-300 text-amber-950'}`}
                >
                    {/* Co chu chan theo ca vw: man 4:3 cot nay hep, chi theo vh
                        thi so giam dinh bi cat mat. 5 giam dinh thi o thap, chi
                        du cho mot dong — them dong nua la day ca man hinh len. */}
                    {isShowFiveReferee ? (
                        <div className="text-[min(1.9vh,1.15vw)] flex items-center justify-center gap-[0.4vh]">
                            {icon} Giám định {i}
                        </div>
                    ) : (
                        <>
                            <div className="text-[min(2.2vh,1.35vw)]">Giám định {i}</div>
                            <div className="text-[min(1.7vh,1vw)] font-semibold flex items-center justify-center gap-[0.4vh]">
                                {icon} {isOnline ? 'Đã kết nối' : 'Chưa kết nối'}
                            </div>
                        </>
                    )}
                </div>
                <div className="flex-1 flex">
                    <div
                        className="flex-1 flex items-center justify-center text-[4vh] leading-none font-bold border-r border-slate-200"
                        style={{ backgroundColor: score?.redBg || 'white', color: score?.redColor || CORNER_RED }}
                    >
                        <span id={`red-score-${i}`}>{score?.redScore || 0}</span>
                    </div>
                    <div
                        className="flex-1 flex items-center justify-center text-[4vh] leading-none font-bold"
                        style={{ backgroundColor: score?.blueBg || 'white', color: score?.blueColor || CORNER_BLUE }}
                    >
                        <span id={`blue-score-${i}`}>{score?.blueScore || 0}</span>
                    </div>
                </div>
            </div>
        );
    }

    /**
     * Ten VDV + don vi trong khung tren. Moi dong luon la MOT dong, dai qua thi
     * FitText tu co chu lai (giong trang giam sat thi quyen) — chieu cao vi the
     * co dinh, ten dai hay may chieu 4:3 cung khong day hang canh cao ra khoi
     * khung hay chui xuong duoi nut don chan / co o goc.
     *
     * Bam vao khung ten la xu thang (co hop xac nhan) ma truoc day khong co dau
     * hieu gi: ro chuot vao vung ten thi vung do sang len va hien goi y. Ben da
     * co cup thi khong hien goi y — cho do dang de cup.
     */
    renderFighterName(name: string, code: string, side: 'red' | 'blue', showWinHint: boolean): React.ReactNode {
        const { isPrioritizeUnitName } = this.state;
        return (
            <div className="group flex-1 min-h-0 self-stretch mx-[0.8vh] px-[1.5vh] flex flex-col justify-center rounded-xl transition-colors hover:bg-white/70">
                {showWinHint && (
                    <div className="absolute top-[1vh] left-1/2 -translate-x-1/2 pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity
                        bg-white border border-slate-200 shadow-sm rounded-full px-[1vh] py-[0.3vh] text-[1.4vh] font-semibold text-slate-600 whitespace-nowrap">
                        <i className="fa-solid fa-trophy text-amber-500 mr-[0.5vh]"></i>Bấm để xử thắng
                    </div>
                )}
                <FitText
                    maxVh={isPrioritizeUnitName ? 3.5 : 5}
                    minVh={1.6}
                    className="text-center"
                    innerClassName="font-bold text-slate-800 leading-tight"
                >
                    <span id={`${side}-fighter`}>{name}</span>
                </FitText>
                {code && (
                    <FitText
                        maxVh={isPrioritizeUnitName ? 5 : 3.5}
                        minVh={1.4}
                        className="text-center"
                        innerClassName="font-semibold text-slate-600 leading-tight"
                    >
                        <span id={`${side}-code`}>{code}</span>
                    </FitText>
                )}
            </div>
        );
    }

    /**
     * Mot o dem duoi ten VDV (nhac nho / canh cao / nga / bien). Bam = +1,
     * dai mong o day = -1 (an/hien the nao: xem `.subtract-btn` trong style.css).
     * So khac 0 thi to vang de nguoi truc lan khan gia thay ngay — vang chu
     * khong do/xanh de khoi lan voi mau goc.
     * Co chu theo vh nhu phan con lai cua man hinh, de len may chieu van doc duoc.
     */
    renderCautionBox(label: string, id: string, value: number, onIncrease: () => void, onDecrease: () => void): React.ReactNode {
        const active = value > 0;
        return (
            <div
                className={`group flex-1 min-w-0 max-w-[11vh] border rounded-lg shadow-sm p-[0.5vh] text-center cursor-pointer transition-colors overflow-hidden relative ${
                    active
                        ? 'bg-amber-300 border-amber-400 text-slate-900 hover:bg-amber-400'
                        : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-100'
                }`}
                onClick={onIncrease}
            >
                <div className={`text-[1.5vh] leading-tight truncate ${active ? 'text-amber-900' : 'text-slate-500'}`}>{label}</div>
                <div className="text-[3.4vh] font-bold leading-tight" id={id}>{value}</div>
                <div
                    className="subtract-btn absolute bottom-0 left-1 right-1 h-2.5 bg-black/10 hover:bg-black/20 rounded-t-lg transition-colors"
                    onClick={(e) => { e.stopPropagation(); onDecrease(); }}
                    title={`Trừ 1 ${label.toLowerCase()}`}
                ></div>
            </div>
        );
    }

    /**
     * Nut "Don chan" o goc trong cua khung ten. Truoc chi co icon va tooltip —
     * man cam ung khong hien tooltip, khan gia cung khong biet o xanh la gi —
     * nen ghi chu ngay canh icon.
     */
    renderLegStrikeButton(active: boolean, src: string, id: string, positionClass: string, onToggle: () => void): React.ReactNode {
        return (
            <div
                className={`absolute top-[0.8vh] ${positionClass} cursor-pointer flex items-center gap-[0.5vh] px-[0.8vh] py-[0.6vh] rounded-xl transition-all duration-300 border-2 ${
                    active
                        ? 'bg-emerald-500 border-emerald-300 text-white shadow-[0_0_15px_rgba(16,185,129,0.6)] scale-110'
                        : 'bg-white border-slate-300 text-slate-700 opacity-60 hover:opacity-100'
                }`}
                onClick={(e) => { e.stopPropagation(); onToggle(); }}
                title="Đòn chân"
            >
                <img className="h-[3.3vh]" id={id} src={src} alt="leg strike" />
                <span className="text-[1.5vh] font-semibold leading-none whitespace-nowrap">Đòn chân</span>
            </div>
        );
    }

    render(): React.ReactNode {
        const { user, access } = this.props;
        const {
            showCodeBoard,
            showModalChooseMatch, matchChooseValue,
            showModalConfirm, confirmTitle, confirmBody, confirmWinnerColor,
            showModalShortcut,
            tournamentName, arenaName,
            matchNo, matchType, matchCategory, matchTime, matchRound,
            redFighterName, redCode, redScore,
            blueFighterName, blueCode, blueScore,
            showMatchPrev, showMatchNext,
            iconWinRed, iconWinBlue,
            timerBgColor,
            redScoreBgColor, redScoreColor,
            blueScoreBgColor, blueScoreColor,
            remindRed, warningRed, medicalRed, fallRed, boundRed,
            remindBlue, warningBlue, medicalBlue, fallBlue, boundBlue,
            redLegStrikeSrc, blueLegStrikeSrc,
            redLegStrikeActive, blueLegStrikeActive,
            showRedFlag, showBlueFlag,
            showRedCaution, showBlueCaution,
            showInternetStatus,
            isShowFiveReferee,
            showQuickMenu,
            showModalFighterInfo,
            showHelpModal
        } = this.state;

        // Calculate referee count for grid
        const refCount = isShowFiveReferee ? 5 : 3;

        // Process tournament name - replace <br>, </br>, <br/> with actual line breaks
        const processedTournamentName = tournamentName
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/<\/br>/gi, '\n');

        // Build match list for dropdown
        const matchList: { no: number; type: string; category: string }[] = [];
        if (this.combatObj) {
            this.combatObj.forEach((match: any, idx: number) => {
                matchList.push({
                    no: idx + 1,
                    type: match.match?.type || '',
                    category: match.match?.category || ''
                });
            });
        }

        // Group matches by type+category
        const matchGroups: { [key: string]: { no: number; type: string; category: string }[] } = {};
        matchList.forEach(m => {
            const key = `${m.type} - ${m.category}` || 'Không xác định';
            if (!matchGroups[key]) matchGroups[key] = [];
            matchGroups[key].push(m);
        });

        return (
            <div className="h-screen w-screen bg-slate-100 flex flex-col overflow-hidden relative">
                {/* Loading Skeleton when no match data - covers entire screen */}
                {(!matchNo || matchNo === 0) && (
                    <div className="absolute inset-0 z-30 flex flex-col overflow-hidden bg-slate-100">
                        {/* Skeleton Header */}
                        <div className="bg-white border-b border-slate-200 py-2 px-4 flex items-center justify-between" style={{ minHeight: '5%' }}>
                            <div className="flex items-center gap-4 flex-1">
                                <div className="h-8 w-8 bg-slate-300 rounded"></div>
                                <div className="h-5 w-48 bg-slate-200 rounded"></div>
                            </div>
                            <div className="flex items-center gap-3">
                                <div className="h-8 w-20 bg-slate-200 rounded"></div>
                                <div className="h-8 w-28 bg-slate-200 rounded"></div>
                                <div className="h-8 w-24 bg-slate-200 rounded"></div>
                                <div className="h-8 w-8 bg-slate-300 rounded-full"></div>
                            </div>
                        </div>
                        {/* Skeleton Top Section */}
                        <div className="flex items-stretch" style={{ height: '35%' }}>
                            {/* Left Fighter Skeleton */}
                            <div className="bg-slate-200 flex flex-col justify-center items-center relative" style={{ width: '35%' }}>
                                <div className="absolute top-2 left-2 h-10 w-14 bg-slate-300 rounded"></div>
                                <div className="absolute top-2 right-2 h-10 w-10 bg-slate-300 rounded"></div>
                                <div className="text-center">
                                    <div className="h-10 w-48 bg-slate-300 rounded mb-3 mx-auto"></div>
                                    <div className="h-6 w-32 bg-slate-300 rounded mx-auto"></div>
                                </div>
                                <div className="absolute bottom-2 w-full px-2 flex justify-center gap-2">
                                    {[1, 2, 3, 4].map(i => (
                                        <div key={i} className="flex-1 max-w-[80px] h-16 bg-slate-300 rounded-lg"></div>
                                    ))}
                                </div>
                            </div>
                            {/* Timer Section Skeleton */}
                            <div className="flex flex-col justify-between items-center py-3 px-2 bg-slate-200" style={{ width: '30%' }}>
                                <div className="flex items-center gap-1">
                                    <div className="h-6 w-6 bg-slate-300 rounded-full"></div>
                                    <div className="h-5 w-20 bg-slate-300 rounded"></div>
                                    <div className="h-6 w-6 bg-slate-300 rounded-full"></div>
                                </div>
                                <div className="h-[16vh] w-[80%] bg-slate-400 rounded-2xl"></div>
                                <div className="h-6 w-24 bg-slate-300 rounded"></div>
                            </div>
                            {/* Right Fighter Skeleton */}
                            <div className="bg-slate-200 flex flex-col justify-center items-center relative" style={{ width: '35%' }}>
                                <div className="absolute top-2 left-2 h-10 w-14 bg-slate-300 rounded"></div>
                                <div className="absolute top-2 right-2 h-10 w-10 bg-slate-300 rounded"></div>
                                <div className="text-center">
                                    <div className="h-10 w-48 bg-slate-300 rounded mb-3 mx-auto"></div>
                                    <div className="h-6 w-32 bg-slate-300 rounded mx-auto"></div>
                                </div>
                                <div className="absolute bottom-2 w-full px-2 flex justify-center gap-2">
                                    {[1, 2, 3, 4].map(i => (
                                        <div key={i} className="flex-1 max-w-[80px] h-16 bg-slate-300 rounded-lg"></div>
                                    ))}
                                </div>
                            </div>
                        </div>
                        {/* Skeleton Bottom Section */}
                        <div className="flex-1 flex items-stretch">
                            {/* Left Score Skeleton */}
                            <div className="flex-1 bg-slate-500 flex items-center justify-center">
                                <div className="h-[40vh] w-[30vh] bg-slate-600 rounded-xl"></div>
                            </div>
                            {/* Referee Score Skeleton */}
                            <div className="flex flex-col justify-center gap-2 px-4 py-4 bg-slate-200" style={{ width: '12%' }}>
                                {[1, 2, 3].map(i => (
                                    <div key={i} className="bg-slate-300 rounded-xl h-16 w-full"></div>
                                ))}
                            </div>
                            {/* Right Score Skeleton */}
                            <div className="flex-1 bg-slate-500 flex items-center justify-center">
                                <div className="h-[40vh] w-[30vh] bg-slate-600 rounded-xl"></div>
                            </div>
                        </div>
                    </div>
                )}

                {/* Header - Tournament Info */}
                {/* Luoi 3 cot: hai cot ben chia deu nen ten giai nam giua man hinh,
                    nhung moi cot ben khong hep hon noi dung cua no — man hep (may
                    chieu 4:3) thi ten giai tu co lai thay vi bi "Sân A" / "Chung Kết"
                    de len nhu khi con canh giua bang absolute + px-[15%] */}
                <div className="bg-white border-b border-slate-200 text-slate-800 py-2 px-4 grid grid-cols-[minmax(max-content,1fr)_minmax(0,5fr)_minmax(max-content,1fr)] items-center gap-4 relative" style={{ minHeight: '7%' }}>
                    <div className="flex items-center gap-3 flex-shrink-0 z-10">
                        {/* Connection Status Dot */}
                        <span 
                            className={`status-dot w-3 h-3 rounded-full block flex-shrink-0 ${
                                !showInternetStatus ? 'bg-green-500' : 'bg-gray-400'
                            }`}
                            data-tooltip={!showInternetStatus ? 'Đã kết nối Internet' : 'Mất kết nối'}
                        ></span>
                        <Link
                            to="/"
                            title="Về trang chủ"
                            className="flex-shrink-0 flex items-center p-1.5 bg-gradient-to-br from-slate-50 to-white border border-slate-200 rounded-lg shadow-sm hover:shadow hover:border-slate-300 transition-all"
                        >
                            <img src={logo} alt="logo" className="h-6" />
                        </Link>
                        <span className="bg-slate-200 px-4 py-1.5 rounded font-bold text-base" id="arena-name">{arenaName}</span>
                    </div>
                    {/* Tournament Name */}
                    <div className="min-w-0 flex items-center justify-center" id="tournamentName">
                        <FitText
                            maxVh={4.5}
                            minVh={1.6}
                            maxHeightVh={6.5}
                            className="text-center"
                            innerClassName="font-black uppercase tracking-wide text-coc-red leading-tight whitespace-pre-line"
                        >
                            {processedTournamentName}
                        </FitText>
                    </div>
                    <div className="flex items-center gap-3 flex-shrink-0 justify-self-end z-10">
                        <span className={`font-bold text-base px-3 py-1.5 rounded ${matchType?.toLowerCase().includes('chung kết') ? 'bg-yellow-400 text-yellow-900' : matchType?.toLowerCase().includes('bán kết') ? 'bg-orange-400 text-orange-900' : ''}`} id="match-type">{matchType}</span>
                        <span className="font-semibold text-base" id="match-category">{matchCategory}</span>

                        {/* Ban cham nhanh phai nhin thay duoc: man hinh nay
                            giong het man giai that, khong bao thi co nguoi cham
                            ca buoi vao ban thu. Con "MO TU DO" thi nam trong
                            menu — xem cham do tren nut banh rang ben duoi. */}
                        {access.tournament.demo && (
                            <span className="bg-red-600 text-white text-xs font-bold px-2 py-1 rounded">
                                CHẤM NHANH
                            </span>
                        )}

                        {/* Don xin quyen ve giua giai: nguoi duyet dang ngoi CHINH o day,
                            khong phai o trang Thiet dat. Chuong tu an khi khong co don nao
                            cho, nen khong an cho cua thanh von da chat nay. */}
                        <NotificationBell user={user} />

                        {/* Quick Menu Button */}
                        <div className="relative">
                            <button 
                                onClick={() => this.setState({ showQuickMenu: !showQuickMenu })}
                                className="w-8 h-8 rounded-full bg-slate-600 hover:bg-slate-700 text-white flex items-center justify-center transition-colors relative"
                            >
                                <i className="fa fa-cog text-sm"></i>
                                {/* Cham bao "co gi do dang bat" — nguoi truc ngoi
                                    ngay day thi thay, khan gia duoi hoi truong
                                    thi khong doc ra chu nao */}
                                {access.tournament.openAccess && !access.tournament.demo && (
                                    <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full
                                        bg-amber-400 border border-white" aria-hidden="true" />
                                )}
                            </button>
                            {showQuickMenu && (
                                <>
                                    {/* Overlay to close menu when clicking outside */}
                                    <div 
                                        className="fixed inset-0 z-40" 
                                        onClick={() => this.setState({ showQuickMenu: false })}
                                    ></div>
                                    <div className="absolute right-0 top-10 bg-white rounded-lg shadow-xl border border-slate-200 py-2 min-w-[220px] z-50">
                                    {/* Trang nay con dung de trinh chieu: ten nguoi dang truc
                                        nam trong day, khong bay tren man hinh ca giai cung nhin */}
                                    <AccountIdentityRow user={user} subtitle={`${arenaName || 'Sân'} · Đối kháng`} />
                                    {/* Trang nay dung de trinh chieu nen canh bao
                                        nam TRONG day: mot nhan "MO TU DO" to tuong
                                        tren man hinh chi noi cho ca hoi truong biet
                                        giai dang khong khoa, ma nguoi duy nhat tat
                                        duoc no thi dang ngoi ngay canh nut nay */}
                                    {access.tournament.openAccess && !access.tournament.demo && (
                                        <div className="px-4 py-2.5 flex items-start gap-2 text-xs text-amber-800
                                            bg-amber-50 border-y border-amber-200">
                                            <i className="fa fa-lock-open mt-0.5 text-amber-500" aria-hidden="true"></i>
                                            <span>
                                                <strong className="block">Giải đang MỞ TỰ DO</strong>
                                                Ai đăng nhập cũng chấm được. Tắt ở trang Cài đặt bên dưới.
                                            </span>
                                        </div>
                                    )}
                                    {access.tournament.demo && (
                                        <button
                                            onClick={() => { this.setState({ showQuickMenu: false }); this.resetDemo(); }}
                                            className="w-full px-4 py-2 text-left text-sm text-red-600 hover:bg-red-50 flex items-center gap-2"
                                        >
                                            <i className="fa fa-rotate-left"></i>
                                            Chấm cặp mới
                                        </button>
                                    )}
                                    <button
                                        onClick={() => { this.setState({ showQuickMenu: false, showCodeBoard: true }); }}
                                        className="w-full px-4 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 flex items-center gap-2"
                                    >
                                        <i className="fa fa-key text-amber-500"></i>
                                        Mã giám định sân này
                                    </button>
                                    {access.availableArenas.length > 1 && (
                                        <button
                                            onClick={() => { this.setState({ showQuickMenu: false }); access.onChangeArena(); }}
                                            className="w-full px-4 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 flex items-center gap-2"
                                        >
                                            <i className="fa fa-arrows-left-right text-slate-400"></i>
                                            Đổi sân
                                        </button>
                                    )}
                                    {/* Loi ra bang chon giai: cung la loi duy nhat sang ban
                                        cham nhanh va tu ban cham nhanh ve giai that */}
                                    <button
                                        onClick={() => { this.setState({ showQuickMenu: false }); access.onChangeTournament(); }}
                                        className="w-full px-4 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 flex items-center gap-2"
                                    >
                                        <i className="fa fa-trophy text-slate-400"></i>
                                        Đổi giải
                                    </button>
                                    <div className="border-t border-slate-200 my-1"></div>
                                    <button 
                                        onClick={() => { this.setState({ showQuickMenu: false, showModalChooseMatch: true }); }}
                                        className="w-full px-4 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 flex items-center gap-2"
                                    >
                                        <i className="fa fa-list text-slate-400"></i>
                                        Chọn trận
                                    </button>
                                    <button 
                                        onClick={() => { this.setState({ showQuickMenu: false, showModalFighterInfo: true }); }}
                                        className="w-full px-4 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 flex items-center gap-2"
                                    >
                                        <i className="fa fa-user text-slate-400"></i>
                                        Thông tin
                                    </button>
                                    <div className="border-t border-slate-200 my-1"></div>
                                    <button 
                                        onClick={() => { this.setState({ showQuickMenu: false, showModalShortcut: true }); }}
                                        className="w-full px-4 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 flex items-center gap-2"
                                    >
                                        <i className="fa fa-keyboard text-slate-400"></i>
                                        Phím tắt
                                    </button>
                                    <button 
                                        onClick={() => { this.setState({ showQuickMenu: false, showHelpModal: true }); }}
                                        className="w-full px-4 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 flex items-center gap-2"
                                    >
                                        <i className="fa fa-circle-question text-slate-400"></i>
                                        Giúp đỡ
                                    </button>
                                    <button 
                                        onClick={() => { this.setState({ showQuickMenu: false }); window.open('/thiet-dat', '_blank'); }}
                                        className="w-full px-4 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 flex items-center gap-2"
                                    >
                                        <i className="fa fa-sliders text-slate-400"></i>
                                        Cài đặt
                                        <i className="fa fa-external-link text-slate-300 text-xs ml-auto"></i>
                                    </button>
                                    <div className="border-t border-slate-200 my-1"></div>
                                    <AccountSignOutItem user={user} />
                                    </div>
                                </>
                            )}
                        </div>
                    </div>
                </div>

                {/* Main Content */}
                <div className="flex-1 flex flex-col relative" style={{ height: '95%' }}>
                    {/* Top Section - Fighter Info & Timer */}
                    <div className="flex items-stretch" style={{ height: '35%' }}>
                        {/* Red Fighter */}
                        {/* Khung ten + canh cao de nen trung tinh: mau goc do/xanh
                            da co o diem lon ngay ben duoi, to them chi lam man hinh nang */}
                        <div className="bg-gradient-to-b from-slate-50 to-slate-200 border-r border-slate-300 flex flex-col justify-start items-center relative cursor-pointer pt-[1.8vh]" style={{ width: '35%' }} onClick={this.redWin}>
                            {/* Co, cup, nut don chan deu co theo vh nhu ten VDV:
                                de px thi man thap (may chieu 720p) nut lon hon khoang
                                trong phia tren ten va de len chu */}
                            {showRedFlag && (
                                <div className="absolute top-[0.8vh] left-[0.8vh]">
                                    <img className="h-[4.5vh] rounded shadow-lg" src={cornerFlagSrc(this.countryRed, 'red')} alt="red flag" />
                                </div>
                            )}
                            {this.renderLegStrikeButton(redLegStrikeActive, redLegStrikeSrc, 'red-leg-strike', 'right-[0.8vh]', this.legStirkeRed)}
                            {iconWinRed && (
                                <div className="absolute top-[0.8vh] left-1/2 -translate-x-1/2">
                                    <i className="fa-solid fa-trophy text-amber-500 text-[3.6vh] leading-none drop-shadow-lg animate-pulse"></i>
                                </div>
                            )}
                            {this.renderFighterName(redFighterName, redCode, 'red', !iconWinRed)}
                            {/* Cautions */}
                            {showRedCaution && (
                                <div className="w-full px-[1vh] pb-[0.8vh] flex justify-center gap-[0.8vh]" onClick={(e) => e.stopPropagation()}>
                                    {this.renderCautionBox('Nhắc nhở', 'remind-red', remindRed, this.remindRedIncrease, this.remindRedDecrease)}
                                    {this.renderCautionBox('Cảnh cáo', 'warning-red', warningRed, this.warningRedIncrease, this.warningRedDecrease)}
                                    {this.renderCautionBox('Ngã', 'fall-red', fallRed, this.fallRedIncrease, this.fallRedDecrease)}
                                    {this.renderCautionBox('Biên', 'bound-red', boundRed, this.boundRedIncrease, this.boundRedDecrease)}
                                </div>
                            )}
                        </div>

                        {/* Timer & Match Info */}
                        <div className="flex flex-col justify-between items-center py-3 px-2" style={{ width: '30%', background: 'linear-gradient(to bottom, #f8fafc, #e2e8f0)' }}>
                            {/* Match Navigation - Top */}
                            <div className="flex items-center gap-1">
                                {showMatchPrev && (
                                    <button onClick={this.prevMatch} className="w-6 h-6 rounded-full bg-slate-300 hover:bg-slate-400 text-slate-600 flex items-center justify-center text-lg transition-colors">
                                        <i className="fa fa-caret-left"></i>
                                    </button>
                                )}
                                {/* So tran la duong ngan nhat den bang chon tran:
                                    hai mui ten hai ben chi di duoc tung tran mot,
                                    ma giua giai thi hay phai nhay han sang mot tran
                                    khac. Truoc day loi duy nhat la menu banh rang —
                                    khong ai doan ra "Chon tran" nam trong do. */}
                                <button
                                    type="button"
                                    id="match-no"
                                    onClick={() => this.setState({ showModalChooseMatch: true })}
                                    title="Bấm để chọn trận khác"
                                    className="text-[2vh] font-semibold text-slate-600 px-1.5 py-0.5 rounded
                                        hover:bg-slate-200 hover:text-slate-800 transition-colors
                                        focus:outline-none focus:ring-2 focus:ring-slate-400"
                                >
                                    Trận {matchNo}
                                </button>
                                {showMatchNext && (
                                    <button onClick={this.nextMatch} className="w-6 h-6 rounded-full bg-slate-300 hover:bg-slate-400 text-slate-600 flex items-center justify-center text-lg transition-colors">
                                        <i className="fa fa-caret-right"></i>
                                    </button>
                                )}
                            </div>
                            {/* Timer - Center and largest */}
                            <div 
                                onClick={this.startTimer} 
                                className="rounded-2xl shadow-xl cursor-pointer transition-transform hover:scale-105 hover:z-10 px-4 py-1 relative"
                                style={{ backgroundColor: timerBgColor || '#1e293b' }}
                            >
                                {/* Co chu theo ca chieu ngang: man 4:3 cot giua chi rong
                                    30% nen 16vh thi o dong ho lan sang khung ten hai ben */}
                                <div className="text-[length:min(16vh,10vw)] leading-none clock-face" id="match-time" style={{ color: getReadableTextColor(timerBgColor || '#1e293b') }}>
                                    {matchTime}
                                </div>
                            </div>
                            {/* Round - Bottom */}
                            <div className="text-[3.5vh] font-bold text-slate-700" id="match-round">{matchRound}</div>
                        </div>

                        {/* Blue Fighter */}
                        <div className="bg-gradient-to-b from-slate-50 to-slate-200 border-l border-slate-300 flex flex-col justify-start items-center relative cursor-pointer pt-[1.8vh]" style={{ width: '35%' }} onClick={this.blueWin}>
                            {showBlueFlag && (
                                <div className="absolute top-[0.8vh] right-[0.8vh]">
                                    <img className="h-[4.5vh] rounded shadow-lg" src={cornerFlagSrc(this.countryBlue, 'blue')} alt="blue flag" />
                                </div>
                            )}
                            {this.renderLegStrikeButton(blueLegStrikeActive, blueLegStrikeSrc, 'blue-leg-strike', 'left-[0.8vh]', this.legStirkeBlue)}
                            {iconWinBlue && (
                                <div className="absolute top-[0.8vh] left-1/2 -translate-x-1/2">
                                    <i className="fa-solid fa-trophy text-amber-500 text-[3.6vh] leading-none drop-shadow-lg animate-pulse"></i>
                                </div>
                            )}
                            {this.renderFighterName(blueFighterName, blueCode, 'blue', !iconWinBlue)}
                            {/* Cautions */}
                            {showBlueCaution && (
                                <div className="w-full px-[1vh] pb-[0.8vh] flex justify-center gap-[0.8vh]" onClick={(e) => e.stopPropagation()}>
                                    {this.renderCautionBox('Nhắc nhở', 'remind-blue', remindBlue, this.remindBlueIncrease, this.remindBlueDecrease)}
                                    {this.renderCautionBox('Cảnh cáo', 'warning-blue', warningBlue, this.warningBlueIncrease, this.warningBlueDecrease)}
                                    {this.renderCautionBox('Ngã', 'fall-blue', fallBlue, this.fallBlueIncrease, this.fallBlueDecrease)}
                                    {this.renderCautionBox('Biên', 'bound-blue', boundBlue, this.boundBlueIncrease, this.boundBlueDecrease)}
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Bottom Section - Scores */}
                    <div className="flex-1 flex items-stretch" style={{ height: '65%' }}>
                        {/* Red Score */}
                        <div
                            className="group flex-1 flex flex-col justify-center items-center relative cursor-pointer transition-all"
                            style={{ backgroundColor: redScoreBgColor || CORNER_RED, color: redScoreColor || 'white' }}
                            onClick={this.redAddition}
                        >
                            <div className="text-[45vh] font-bold leading-none" id="red-score">{redScore}</div>
                            <div
                                className="subtract-btn absolute inset-x-0 bottom-0 h-[15%] cursor-pointer bg-black/30 flex items-center justify-center text-white text-[4vh]"
                                onClick={(e) => { e.stopPropagation(); this.redSubtraction(); }}
                                title="Trừ 1 điểm"
                            >
                                <i className="fa fa-minus"></i>
                            </div>
                        </div>

                        {/* Referee Scores */}
                        <div className="flex flex-col justify-center gap-2 px-4 py-4" style={{ width: '12%', background: 'linear-gradient(to bottom, #f1f5f9, #e2e8f0)' }}>
                            {[1, 2, 3].map(i => this.renderRefereeCard(i))}
                            {isShowFiveReferee && [4, 5].map(i => this.renderRefereeCard(i))}
                        </div>

                        {/* Blue Score */}
                        <div
                            className="group flex-1 flex flex-col justify-center items-center relative cursor-pointer transition-all"
                            style={{ backgroundColor: blueScoreBgColor || CORNER_BLUE, color: blueScoreColor || 'white' }}
                            onClick={this.blueAddition}
                        >
                            <div className="text-[45vh] font-bold leading-none" id="blue-score">{blueScore}</div>
                            <div
                                className="subtract-btn absolute inset-x-0 bottom-0 h-[15%] cursor-pointer bg-black/30 flex items-center justify-center text-white text-[4vh]"
                                onClick={(e) => { e.stopPropagation(); this.blueSubtraction(); }}
                                title="Trừ 1 điểm"
                            >
                                <i className="fa fa-minus"></i>
                            </div>
                        </div>
                    </div>
                </div>

                <CodeBoardModal
                    isOpen={showCodeBoard}
                    onClose={() => this.setState({ showCodeBoard: false })}
                    tournament={access.tournament}
                    viewerUid={this.props.user.uid}
                    arenaKeys={[access.arenaKey]}
                />

                {/* Choose Match Modal - Grouped by Type/Category */}
                <div className={`fixed inset-0 z-50 ${showModalChooseMatch ? 'flex' : 'hidden'} items-center justify-center bg-black/50`}>
                    <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl mx-4 overflow-hidden">
                        <div className="bg-gradient-to-r from-blue-500 to-indigo-600 p-4">
                            <div className="flex items-center justify-between">
                                <h5 className="text-white font-bold text-lg flex items-center gap-2">
                                    <i className="fa-solid fa-list"></i>Chọn trận theo nội dung
                                </h5>
                                <button onClick={() => this.setState({ showModalChooseMatch: false })} className="text-white/80 hover:text-white transition-colors">
                                    <i className="fa-solid fa-xmark text-xl"></i>
                                </button>
                            </div>
                        </div>
                        <div className="p-4 max-h-[65vh] overflow-y-auto">
                            {Object.keys(matchGroups).length > 0 ? (
                                <div className="space-y-5">
                                    {Object.entries(matchGroups).map(([typeCat, matches], gi) => (
                                        <div key={gi} className="border border-slate-200 rounded-xl overflow-hidden">
                                            {/* Type/Category Header */}
                                            <div className="bg-blue-600 px-4 py-3 font-bold text-white flex items-center gap-2">
                                                <i className="fa-solid fa-trophy"></i>
                                                <span>{typeCat}</span>
                                                <span className="ml-auto bg-white/20 px-2 py-0.5 rounded text-sm">{matches.length} trận</span>
                                            </div>
                                            {/* Matches grid */}
                                            <div className="p-3 grid grid-cols-5 sm:grid-cols-6 md:grid-cols-8 gap-2 bg-slate-50">
                                                {matches.map((m, idx) => {
                                                    const isCurrentMatch = m.no === matchNo;
                                                    return (
                                                        <button
                                                            key={idx}
                                                            onClick={() => {
                                                                this.matchNoCurrent = m.no;
                                                                this.restoreMatch();
                                                                this.setState({ showModalChooseMatch: false });
                                                            }}
                                                            className={`text-center px-2 py-3 rounded-lg transition-colors border hover:shadow-md ${
                                                                isCurrentMatch 
                                                                    ? 'bg-amber-400 border-amber-500 ring-2 ring-amber-300' 
                                                                    : 'bg-white hover:bg-blue-100 border-slate-200 hover:border-blue-500'
                                                            }`}
                                                        >
                                                            <div className={`text-lg font-bold ${isCurrentMatch ? 'text-white' : 'text-blue-600'}`}>{m.no}</div>
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <div className="text-center py-8 text-slate-500">Chưa có dữ liệu trận đấu</div>
                            )}
                        </div>
                        <div className="flex justify-end px-6 py-3 border-t bg-slate-50">
                            <button onClick={() => this.setState({ showModalChooseMatch: false })} className="px-5 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-medium rounded-lg transition-colors">Đóng</button>
                        </div>
                    </div>
                </div>

                {/* Confirm Modal */}
                <div className={`fixed inset-0 z-50 ${showModalConfirm ? 'flex' : 'hidden'} items-center justify-center bg-black/60 backdrop-blur-sm`}>
                    <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md mx-4 overflow-hidden">
                        <div className={`px-6 py-4 ${
                            confirmWinnerColor === 'red' 
                                ? 'bg-gradient-to-r from-red-500 to-red-600' 
                                : confirmWinnerColor === 'blue' 
                                    ? 'bg-gradient-to-r from-blue-500 to-blue-600'
                                    : 'bg-gradient-to-r from-amber-500 to-orange-500'
                        }`}>
                            <div className="flex items-center gap-3">
                                <div className="w-10 h-10 bg-white/20 rounded-full flex items-center justify-center">
                                    <i className={`fa-solid ${confirmWinnerColor ? 'fa-trophy' : 'fa-question'} text-white text-lg`}></i>
                                </div>
                                <h5 className="text-lg font-bold text-white" dangerouslySetInnerHTML={{ __html: confirmTitle }}></h5>
                            </div>
                        </div>
                        <div className="p-6">
                            <p className="text-slate-600 text-base leading-relaxed" dangerouslySetInnerHTML={{ __html: confirmBody }}></p>
                        </div>
                        <div className="flex gap-3 px-6 py-4 bg-slate-50 border-t">
                            <button onClick={() => this.setState({ showModalConfirm: false, confirmWinnerColor: null })} className="flex-1 px-4 py-2.5 bg-slate-200 hover:bg-slate-300 text-slate-700 font-semibold rounded-xl transition-colors">
                                <i className="fa-solid fa-xmark mr-2"></i>Hủy
                            </button>
                            <button onClick={this.handleConfirmOK} id="buttonConfirmOK" className={`flex-1 px-4 py-2.5 text-white font-semibold rounded-xl transition-all shadow-lg hover:shadow-xl ${
                                confirmWinnerColor === 'red'
                                    ? 'bg-gradient-to-r from-red-500 to-red-600 hover:from-red-600 hover:to-red-700'
                                    : confirmWinnerColor === 'blue'
                                        ? 'bg-gradient-to-r from-blue-500 to-blue-600 hover:from-blue-600 hover:to-blue-700'
                                        : 'bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600'
                            }`}>
                                <i className="fa-solid fa-check mr-2"></i>Xác nhận
                            </button>
                        </div>
                    </div>
                </div>

                {/* Fighter Info Modal - Using Component */}
                <FighterInfoModal
                    isOpen={showModalFighterInfo}
                    onClose={() => this.setState({ showModalFighterInfo: false })}
                    combatObj={this.combatObj}
                    currentMatchNo={matchNo}
                    currentCategory={matchCategory}
                    tournamentName={tournamentName}
                    arenaName={arenaName}
                />

                {/* Help Modal */}
                {showHelpModal && (
                    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4" onClick={() => this.setState({ showHelpModal: false })}>
                        <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden" onClick={(e) => e.stopPropagation()}>
                            {/* Header */}
                            <div className="bg-gradient-to-r from-blue-500 to-indigo-600 p-4">
                                <div className="flex items-center justify-between">
                                    <h5 className="text-white font-bold text-lg flex items-center gap-2">
                                        <i className="fa-solid fa-circle-question"></i>Hướng dẫn sử dụng
                                    </h5>
                                    <button onClick={() => this.setState({ showHelpModal: false })} className="text-white/80 hover:text-white transition-colors">
                                        <i className="fa-solid fa-xmark text-xl"></i>
                                    </button>
                                </div>
                            </div>
                            
                            <div className="p-5">
                                {/* Status Dot Section */}
                                <div>
                                    <div className="flex items-center gap-2 mb-3">
                                        <i className="fa-solid fa-signal text-slate-400"></i>
                                        <span className="font-semibold text-slate-700">Trạng thái kết nối</span>
                                    </div>
                                    <div className="grid grid-cols-2 gap-3 text-sm">
                                        <div className="flex items-center gap-2 p-2 bg-slate-50 rounded-lg">
                                            <span className="w-3 h-3 rounded-full bg-green-500 shadow-sm"></span>
                                            <span className="text-slate-600">Đã kết nối Internet</span>
                                        </div>
                                        <div className="flex items-center gap-2 p-2 bg-slate-50 rounded-lg">
                                            <span className="w-3 h-3 rounded-full bg-gray-400 shadow-sm"></span>
                                            <span className="text-slate-600">Mất kết nối</span>
                                        </div>
                                    </div>
                                </div>
                            </div>
                            
                            <div className="px-5 py-3 bg-slate-50 border-t">
                                <button onClick={() => this.setState({ showHelpModal: false })}
                                    className="w-full py-2.5 rounded-xl bg-blue-600 text-white font-medium hover:bg-blue-700 transition-colors">Đã hiểu</button>
                            </div>
                        </div>
                    </div>
                )}

                {/* Shortcut Modal */}
                {showModalShortcut && (
                    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4" onClick={() => this.setState({ showModalShortcut: false })}>
                        <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden" onClick={(e) => e.stopPropagation()}>
                            {/* Header */}
                            <div className="bg-gradient-to-r from-blue-500 to-indigo-600 p-4">
                                <div className="flex items-center justify-between">
                                    <h5 className="text-white font-bold text-lg flex items-center gap-2">
                                        <i className="fa-solid fa-keyboard"></i>Phím tắt
                                    </h5>
                                    <button onClick={() => this.setState({ showModalShortcut: false })} className="text-white/80 hover:text-white transition-colors">
                                        <i className="fa-solid fa-xmark text-xl"></i>
                                    </button>
                                </div>
                            </div>
                            
                            <div className="p-5">
                                {/* Chấm điểm */}
                                <div className="mb-4">
                                    <div className="flex items-center gap-2 mb-3">
                                        <i className="fa-solid fa-star text-slate-400"></i>
                                        <span className="font-semibold text-slate-700">Chấm điểm</span>
                                    </div>
                                    <div className="grid grid-cols-2 gap-2">
                                        <div className="flex items-center gap-2 p-3 bg-red-50 rounded-xl border border-red-100">
                                            <span className="w-8 h-8 bg-red-500 text-white rounded flex items-center justify-center font-bold">↑</span>
                                            <span className="text-red-700 text-sm">+1 Đỏ</span>
                                        </div>
                                        <div className="flex items-center gap-2 p-3 bg-red-50 rounded-xl border border-red-100">
                                            <span className="w-8 h-8 bg-red-500 text-white rounded flex items-center justify-center font-bold">←</span>
                                            <span className="text-red-700 text-sm">-1 Đỏ</span>
                                        </div>
                                        <div className="flex items-center gap-2 p-3 bg-blue-50 rounded-xl border border-blue-100">
                                            <span className="w-8 h-8 bg-blue-500 text-white rounded flex items-center justify-center font-bold">→</span>
                                            <span className="text-blue-700 text-sm">+1 Xanh</span>
                                        </div>
                                        <div className="flex items-center gap-2 p-3 bg-blue-50 rounded-xl border border-blue-100">
                                            <span className="w-8 h-8 bg-blue-500 text-white rounded flex items-center justify-center font-bold">↓</span>
                                            <span className="text-blue-700 text-sm">-1 Xanh</span>
                                        </div>
                                    </div>
                                </div>
                                
                                {/* Divider */}
                                <div className="border-t border-slate-200 my-4"></div>

                                {/* Điều khiển */}
                                <div className="mb-4">
                                    <div className="flex items-center gap-2 mb-3">
                                        <i className="fa-solid fa-gamepad text-slate-400"></i>
                                        <span className="font-semibold text-slate-700">Điều khiển</span>
                                    </div>
                                    <div className="grid grid-cols-2 gap-2">
                                        <div className="flex items-center gap-2 p-3 bg-slate-100 rounded-xl border border-slate-200">
                                            <span className="w-12 h-8 bg-slate-600 text-white rounded flex items-center justify-center text-xs font-bold">Space</span>
                                            <span className="text-slate-700 text-sm">Đồng hồ</span>
                                        </div>
                                        <div className="flex items-center gap-2 p-3 bg-slate-100 rounded-xl border border-slate-200">
                                            <span className="w-8 h-8 bg-slate-600 text-white rounded flex items-center justify-center font-bold">R</span>
                                            <span className="text-slate-700 text-sm">Reset timer</span>
                                        </div>
                                        <div className="flex items-center gap-2 p-3 bg-slate-100 rounded-xl border border-slate-200">
                                            <span className="w-8 h-8 bg-slate-600 text-white rounded flex items-center justify-center font-bold">C</span>
                                            <span className="text-slate-700 text-sm">Chọn trận</span>
                                        </div>
                                        <div className="flex items-center gap-2 p-3 bg-slate-100 rounded-xl border border-slate-200">
                                            <span className="w-8 h-8 bg-slate-600 text-white rounded flex items-center justify-center font-bold">T</span>
                                            <span className="text-slate-700 text-sm">Trận trước</span>
                                        </div>
                                    </div>
                                </div>

                                {/* Divider */}
                                <div className="border-t border-slate-200 my-4"></div>

                                {/* Kết thúc trận */}
                                <div>
                                    <div className="flex items-center gap-2 mb-3">
                                        <i className="fa-solid fa-trophy text-slate-400"></i>
                                        <span className="font-semibold text-slate-700">Kết thúc trận</span>
                                    </div>
                                    <div className="grid grid-cols-2 gap-2">
                                        <div className="flex items-center gap-2 p-3 bg-red-50 rounded-xl border border-red-100">
                                            <span className="w-8 h-8 bg-red-500 text-white rounded flex items-center justify-center font-bold">D</span>
                                            <span className="text-red-700 text-sm">Đỏ thắng</span>
                                        </div>
                                        <div className="flex items-center gap-2 p-3 bg-blue-50 rounded-xl border border-blue-100">
                                            <span className="w-8 h-8 bg-blue-500 text-white rounded flex items-center justify-center font-bold">X</span>
                                            <span className="text-blue-700 text-sm">Xanh thắng</span>
                                        </div>
                                        <div className="flex items-center gap-2 p-3 bg-slate-100 rounded-xl border border-slate-200">
                                            <span className="w-8 h-8 bg-slate-600 text-white rounded flex items-center justify-center font-bold">I</span>
                                            <span className="text-slate-700 text-sm">Thông tin VĐV</span>
                                        </div>
                                    </div>
                                </div>
                            </div>
                            
                            <div className="px-5 py-3 bg-slate-50 border-t">
                                <button onClick={() => this.setState({ showModalShortcut: false })}
                                    className="w-full py-2.5 rounded-xl bg-blue-600 text-white font-medium hover:bg-blue-700 transition-colors">Đã hiểu</button>
                            </div>
                        </div>
                    </div>
                )}

                <div style={{ display: 'none' }}>
                    <audio id="sound">
                        <source src={sound} type="audio/mpeg" />
                    </audio>
                </div>
                <ToastContainer position="top-center" autoClose={800} hideProgressBar />

            </div>
        );
    }
}

export default GiamSatDoiKhangContainer;
