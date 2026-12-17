import io
import os
import time
import math
from datetime import date, datetime
import re
import sys
import json
import requests
import pandas as pd
from bs4 import BeautifulSoup
import gspread
from oauth2client.service_account import ServiceAccountCredentials

# ==========================================
# CONFIGURATION
# ==========================================
def _load_env_file(path):
    """KEY=VALUE lines from a local file into the environment (values already set win). Keeps the screener.in login
    out of this script: put SCREENER_EMAIL and SCREENER_PASSWORD in .env.screener next to it."""
    try:
        with open(path, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    k, v = line.split("=", 1)
                    os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))
    except FileNotFoundError:
        pass


_load_env_file(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env.screener"))
SCREENER_EMAIL    = os.environ.get("SCREENER_EMAIL", "")
SCREENER_PASSWORD = os.environ.get("SCREENER_PASSWORD", "")
CREDS_FILE        = os.environ.get("GOOGLE_CREDS_FILE", os.path.join(os.path.dirname(os.path.abspath(__file__)), "credentials.json"))
SPREADSHEET_ID    = os.environ.get("SCREENER_SHEET_ID", "")            # in .env.screener / a GitHub secret
TAB_NAME          = "screener"
LOOP_INTERVAL_HRS = 6  # Change this to change the update interval (e.g., 1, 6, 12, 24)

# Target tickers
TICKERS = [
    "20MICRONS", "21STCENMGM", "360ONE", "3BBLACKBIO", "3IINFOLTD", "3MINDIA", "3PLAND", "5PAISA", "63MOONS",
    "A2ZINFRA", "AAATECH", "AADHARHFC", "AAKASH", "AAREYDRUGS", "AARNAV", "AARON", "AARTECH", "AARTIDRUGS",
    "AARTIIND", "AARTIPHARM", "AARTISURF", "AARVI", "AASTHA", "AAVAS", "ABAN", "ABANSENT", "ABB", "ABBOTINDIA",
    "ABCAPITAL", "ABCOTS", "ABDL", "ABFRL", "ABINFRA", "ABLBL", "ABMINTLLTD", "ABMKNO", "ABREL", "ABSLAMC", "ACC",
    "ACCELYA", "ACCURACY", "ACE", "ACEINTEG", "ACI", "ACL", "ACMESOLAR", "ACSTECH", "ACUTAAS", "ADANIENSOL",
    "ADANIENT", "ADANIGREEN", "ADANIPORTS", "ADANIPOWER", "ADFFOODS", "ADL", "ADOR", "ADROITINFO", "ADSL",
    "ADVAIT", "ADVANCE", "ADVANIHOTR", "ADVENTHTL", "ADVENZYMES", "AEGISLOG", "AEGISVOPAK", "AEPL", "AEQUS",
    "AEROENTER", "AEROFLEX", "AERONEU", "AEROPLANE", "AETHER", "AFCONS", "AFFLE", "AFFORDABLE", "AFIL", "AFSL",
    "AGARIND", "AGARWALEYE", "AGI", "AGIIL", "AGL", "AGRITECH", "AGROPHOS", "AHCL", "AHLADA", "AHLEAST",
    "AHLUCONT", "AHLWEST", "AIAENG", "AIIL", "AIRAN", "AIROLAM", "AJANTPHARM", "AJAXENGG", "AJMERA", "AJOONI",
    "AKASH", "AKCAPIT", "AKG", "AKI", "AKSHAR", "AKSHARCHEM", "AKSHOPTFBR", "AKUMS", "ALANKIT", "ALBERTDAVD",
    "ALEMBICLTD", "ALGOQUANT", "ALICON", "ALIVUS", "ALKALI", "ALKEM", "ALKYLAMINE", "ALLCARGO", "ALLDIGI",
    "ALLTIME", "ALMONDZ", "ALOKINDS", "ALPA", "ALPHAGEO", "ALPINETEX", "AMAGI", "AMANTA", "AMBALALSA", "AMBER",
    "AMBICAAGAR", "AMBIKCO", "AMBUJACEM", "AMDIND", "AMJLAND", "AMNPLST", "AMRUTANJAN", "ANANDRATHI", "ANANTRAJ",
    "ANDHRAPAP", "ANDHRSUGAR", "ANGELONE", "ANIKINDS", "ANKITMETAL", "ANMOL", "ANSALAPI", "ANTELOPUS", "ANTGRAPHIC",
    "ANTHEM", "ANUHPHR", "ANUP", "ANURAS", "APARINDS", "APCL", "APCOTEXIND", "APEX", "APLAPOLLO", "APLLTD",
    "APOLLO", "APOLLOHOSP", "APOLLOPIPE", "APOLLOTYRE", "APOLSINHOT", "APTECHT", "APTUS", "AQYLON", "ARCHIDPLY",
    "ARCHIES", "ARE&M", "ARENTERP", "ARFIN", "ARIES", "ARIHANT", "ARIHANTCAP", "ARIHANTSUP", "ARIS", "ARKADE",
    "ARMANFIN", "AROGRANITE", "ARROWGREEN", "ARSHIYA", "ARSSBL", "ARTEMISMED", "ARTNIRMAN", "ARVEE", "ARVIND",
    "ARVINDFASN", "ARVSMART", "ASAHIINDIA", "ASAHISONG", "ASAL", "ASALCBR", "ASHAPURMIN", "ASHIANA", "ASHIKAG",
    "ASHIMASYN", "ASHOKA", "ASHOKAMET", "ASHOKLEY", "ASIANENE", "ASIANHOTNR", "ASIANPAINT", "ASIANTILES",
    "ASKAUTOLTD", "ASMS", "ASPINWALL", "ASTAR", "ASTEC", "ASTERDM", "ASTRAL", "ASTRAMICRO", "ASTRAZEN", "ASTRON",
    "ATALREAL", "ATAM", "ATGL", "ATHERENERG", "ATL", "ATLANTAA", "ATLANTAELE", "ATLASCYCLE", "ATUL", "ATULAUTO",
    "AUBANK", "AURIONPRO", "AUROPHARMA", "AURUM", "AURUS", "AUSOMENT", "AUTOAXLES", "AUTOIND", "AVADHSUGAR",
    "AVALON", "AVANTEL", "AVANTIFEED", "AVG", "AVL", "AVONMORE", "AVROIND", "AVTNPL", "AWFIS", "AWHCL", "AWL",
    "AXISBANK", "AXISCADES", "AXITA", "AYE", "AYMSYNTEX", "AZAD", "BAFNAPH", "BAGFILMS", "BAIDFIN", "BAJAJ-AUTO",
    "BAJAJCON", "BAJAJELEC", "BAJAJFINSV", "BAJAJHCARE", "BAJAJHFL", "BAJAJHIND", "BAJAJHLDNG", "BAJAJINDEF",
    "BAJAJST", "BAJEL", "BAJFINANCE", "BALAJEE", "BALAJITELE", "BALAMINES", "BALAXI", "BALKRISHNA", "BALKRISIND",
    "BALMLAWRIE", "BALPHARMA", "BALRAMCHIN", "BALUFORGE", "BANARBEADS", "BANARISUG", "BANCOINDIA", "BANDHANBNK",
    "BANG", "BANKA", "BANKBARODA", "BANKINDIA", "BANSALWIRE", "BANSWRAS", "BASF", "BASML", "BATAINDIA", "BATLIBOI",
    "BAYERCROP", "BBL", "BBOX", "BBTC", "BBTCL", "BCG", "BCLIND", "BCONCEPTS", "BCPL", "BDL", "BEARDSELL",
    "BECTORFOOD", "BEDMUTHA", "BEEKAY", "BEL", "BELLACASA", "BELRISE", "BEML", "BENGALASM", "BEPL", "BERGEPAINT",
    "BESTAGRO", "BETA", "BFINVEST", "BFUTILITIE", "BGRENERGY", "BHAGCHEM", "BHAGERIA", "BHAGYANGR", "BHANDARI",
    "BHARATCOAL", "BHARATFORG", "BHARATGEAR", "BHARATRAS", "BHARATSE", "BHARATWIRE", "BHARTIARTL", "BHARTIHEXA",
    "BHEL", "BI", "BIGBLOC", "BIKAJI", "BIL", "BILVYAPAR", "BIMETAL", "BIOCON", "BIOFILCHEM", "BIRLACABLE",
    "BIRLACORPN", "BIRLAMONEY", "BIRLANU", "BIRLAPREC", "BLACKBUCK", "BLACKROSE", "BLAL", "BLBLIMITED", "BLIL",
    "BLISSGVS", "BLKASHYAP", "BLS", "BLSE", "BLUECHIP", "BLUECOAST", "BLUEDART", "BLUEJET", "BLUESTARCO",
    "BLUESTONE", "BLUSPRING", "BMWVENTLTD", "BNAGROCHEM", "BNALTD", "BODALCHEM", "BOHRAIND", "BOMDYEING", "BONLON",
    "BORANA", "BOROLTD", "BORORENEW", "BOROSCI", "BOSCH-HCIL", "BOSCHLTD", "BPCL", "BPL", "BRIGADE", "BRIGHOTEL",
    "BRITANNIA", "BRNL", "BROOKS", "BSE", "BSHSL", "BSL", "BSOFT", "BTML", "BTTL", "BUILDPRO", "BUTTERFLY",
    "BVCL", "BYKE", "CALSOFT", "CAMLINFINE", "CAMPUS", "CAMS", "CANBK", "CANFINHOME", "CANHLIFE", "CANTABIL",
    "CAPACITE", "CAPILLARY", "CAPITALSFB", "CAPLIPOINT", "CAPTRUST", "CARBORUNIV", "CARERATING", "CARRARO",
    "CARTRADE", "CARYSIL", "CASTROLIND", "CCAVENUE", "CCCL", "CCHHL", "CCL", "CDSL", "CEATLTD", "CEIGALL",
    "CEINSYS", "CELEBRITY", "CELLO", "CEMPRO", "CENTENKA", "CENTEXT", "CENTRALBK", "CENTRUM", "CENTUM", "CENTURYPLY",
    "CERA", "CEREBRAINT", "CESC", "CEWATER", "CGCL", "CGPOWER", "CHALET", "CHAMBLFERT", "CHEMBOND", "CHEMBONDCH",
    "CHEMCON", "CHEMFAB", "CHEMPLASTS", "CHENNPETRO", "CHEVIOT", "CHOICEIN", "CHOLAFIN", "CHOLAHLDNG", "CIEINDIA",
    "CIFL", "CINELINE", "CINEVISTA", "CIPLA", "CLEAN", "CLEANMAX", "CLEDUCATE", "CLSEL", "CMLL", "CMPDI",
    "CMRGREEN", "CMSINFO", "CNL", "COALINDIA", "COASTCORP", "COCHINSHIP", "COCKERILL", "COFFEEDAY", "COFORGE",
    "COHANCE", "COLPAL", "COMFINTE", "COMPINFO", "COMPUSOFT", "COMSYN", "CONCOR", "CONCORDBIO", "CONFIPET",
    "CONSOFINVT", "CONTROLPR", "CORALFINAC", "CORDELIA", "CORDSCABLE", "COROMANDEL", "CORONA", "COSMOFIRST",
    "COUNCODOS", "CPCAP", "CPEDU", "CPL", "CPPLUS", "CRAFTSMAN", "CRAMC", "CREATIVEYE", "CREDITACC", "CREST",
    "CRISIL", "CRIZAC", "CROMPTON", "CROWN", "CSBBANK", "CSLFINANCE", "CSM", "CTE", "CUB", "CUBEXTUB",
    "CUMMINSIND", "CUPID", "CURAA", "CYBERMEDIA", "CYBERTECH", "CYIENT", "CYIENTDLM", "DABUR", "DAICHI", "DALBHARAT",
    "DALMIASUG", "DAMCAPITAL", "DAMODARIND", "DANGEE", "DATAMATICS", "DATAPATTNS", "DAVANGERE", "DBCORP", "DBEIL",
    "DBL", "DBOL", "DBREALTY", "DBSTOCKBRO", "DCAL", "DCBBANK", "DCI", "DCM", "DCMFINSERV", "DCMNVL", "DCMSHRIRAM",
    "DCMSIL", "DCMSRIND", "DCW", "DCXINDIA", "DDEVPLSTIK", "DECCANCE", "DECNGOLD", "DEEDEV", "DEEPAKFERT",
    "DEEPAKNTR", "DEEPINDS", "DELHIVERY", "DELPHIFX", "DELTACORP", "DELTAMAGNT", "DEN", "DENORA", "DENTA",
    "DEVIT", "DEVX", "DEVYANI", "DGCONTENT", "DHAMPURSUG", "DHANBANK", "DHANUKA", "DHARAN", "DHARMAJ", "DHRUV",
    "DHUNINV", "DIACABS", "DIAMINESQ", "DIAMONDYD", "DICIND", "DIFFNKG", "DIGIDRIVE", "DIGISPICE", "DIGITIDE",
    "DIGJAMLMTD", "DISAQ", "DISHTV", "DIVGIITTS", "DIVISLAB", "DIXON", "DJML", "DLF", "DLINKINDIA", "DMART",
    "DMCC", "DNAMEDIA", "DODLA", "DOLATALGO", "DOLLAR", "DOLPHIN", "DOMS", "DONEAR", "DPABHUSHAN", "DPSCLTD",
    "DPWIRES", "DRAGARWQ", "DRCSYSTEMS", "DREAMFOLKS", "DREDGECORP", "DRREDDY", "DSFCL", "DSSL", "DTIL", "DUCON",
    "DVL", "DWARKESH", "DYCL", "DYNAMATECH", "DYNPRO", "E2E", "EASEMYTRIP", "EASTSILK", "EBGNG", "ECLERX",
    "ECOSMOBLTY", "EDELWEISS", "EFCIL", "EICHERMOT", "EIDPARRY", "EIEL", "EIFFL", "EIHAHOTELS", "EIHOTEL",
    "EIMCOELECO", "EKC", "ELANTAS", "ELCIDIN", "ELDEHSG", "ELECON", "ELECTCAST", "ELECTHERM", "ELGIEQUIP",
    "ELGIRUBCO", "ELIN", "ELITECON", "ELLEN", "ELPROINTL", "EMAMILTD", "EMAMIPAP", "EMAMIREAL", "EMBDL", "EMCURE",
    "EMIL", "EMKAY", "EMMBI", "EMMVEE", "EMPOWER", "EMSLIMITED", "EMUDHRA", "ENDURANCE", "ENERGYDEV", "ENGINERSIN",
    "ENIL", "ENRIN", "ENTERO", "EPACK", "EPACKPEB", "EPIGRAL", "EPL", "EQUIPPP", "EQUITASBNK", "ERIS", "ESABINDIA",
    "ESAFSFB", "ESCORTS", "ESSARSHPNG", "ESSENTIA", "ESTER", "ETERNAL", "ETHOSLTD", "EUROBOND", "EUROPRATIK",
    "EUROTEXIND", "EVEREADY", "EVERESTIND", "EXCELINDUS", "EXCELSOFT", "EXICOM", "EXIDEIND", "EXPLEOSOL", "EXXARO",
    "FABTECH", "FACT", "FAIRCHEMOR", "FAZE3Q", "FCL", "FCSSOFT", "FDC", "FEDDERSHOL", "FEDERALBNK", "FEDFINA",
    "FEL", "FELDVR", "FERMENTA", "FIBERWEB", "FIEMIND", "FILATEX", "FILATFASH", "FINCABLES", "FINEORG", "FINKURVE",
    "FINOPB", "FIRSTCRY", "FISCHER", "FIVESTAR", "FLAIR", "FLEXITUFF", "FLFL", "FLUOROCHEM", "FMGOETZE", "FMNL",
    "FOCUS", "FOODSIN", "FORCEMOT", "FORTIS", "FOSECOIND", "FRACTAL", "FRONTSP", "FSL", "FUSION", "GABRIEL",
    "GAEL", "GAIL", "GALAPREC", "GALAXYSURF", "GALLANTT", "GANDHAR", "GANDHITUBE", "GANECOS", "GANESHBE", "GANESHCP",
    "GANESHHOU", "GANGAFORGE", "GANGESSECU", "GARFIBRES", "GARUDA", "GATECH", "GATECHDVR", "GATEWAY", "GAUDIUMIVF",
    "GAYAHWS", "GAYAPROJ", "GCSL", "GEECEE", "GEEKAYWIRE", "GEMAROMA", "GENCON", "GENESYS", "GENUSPAPER",
    "GENUSPOWER", "GEOJITFSL", "GESHIP", "GFLLIMITED", "GHCL", "GHCLTEXTIL", "GICHSGFIN", "GICL", "GICRE",
    "GILLANDERS", "GILLETTE", "GINNIFILA", "GIPCL", "GKENERGY", "GKSL", "GKWLIMITED", "GLAND", "GLAXO",
    "GLENMARK", "GLFL", "GLOBAL", "GLOBALE", "GLOBALVECT", "GLOBE", "GLOBECIVIL", "GLOBUSSPR", "GLOSTERLTD",
    "GLOTTIS", "GMBREW", "GMDCLTD", "GMMPFAUDLR", "GMRAIRPORT", "GMRP&UI", "GNA", "GNFC", "GNRL", "GOACARBON",
    "GOCLCORP", "GOCOLORS", "GODAVARIB", "GODFRYPHLP", "GODIGIT", "GODREJAGRO", "GODREJCP", "GODREJIND", "GODREJPROP",
    "GOKEX", "GOKUL", "GOKULAGRO", "GOLDENTOBC", "GOLDIAM", "GOLDTECH", "GOODLUCK", "GOODYEAR", "GOPAL", "GOYALALUM",
    "GPIL", "GPPL", "GPTHEALTH", "GPTINFRA", "GRADIENTE", "GRANDOAK", "GRANULES", "GRAPHITE", "GRASIM", "GRAUWEIL",
    "GRAVISSHO", "GRAVITA", "GREAVESCOT", "GREENLAM", "GREENPANEL", "GREENPLY", "GREENPOWER", "GRINDWELL",
    "GRINFRA", "GRMOVER", "GROBTEA", "GROWW", "GRPLTD", "GRSE", "GRWRHITECH", "GSFC", "GSLSU", "GSPCROP", "GSS",
    "GTECJAINX", "GTL", "GTLINFRA", "GTPL", "GUFICBIO", "GUJALKALI", "GUJAPOLLO", "GUJENERGY", "GUJRAFFIA",
    "GUJTHEM", "GULFOILLUB", "GULFPETRO", "GULPOLY", "GVKPIL", "GVPIL", "GVPTECH", "GVT&D", "GYFTR", "HAL",
    "HALDER", "HALDYNGL", "HALEOSLABS", "HAPPSTMNDS", "HAPPYFORGE", "HARDWYN", "HARIOMPIPE", "HARRMALAYA",
    "HARSHA", "HATHWAY", "HATSUN", "HAVELLS", "HAVISHA", "HAWKINCOOK", "HBESD", "HBLENGINE", "HBSL", "HCC",
    "HCG", "HCL-INSYS", "HCLTECH", "HDBFS", "HDFCAMC", "HDFCBANK", "HDFCLIFE", "HDIL", "HEADSUP", "HEALTHX",
    "HECPROJECT", "HEG", "HEIDELBERG", "HEMIPROP", "HERANBA", "HERITGFOOD", "HEROMOTOCO", "HESTERBIO", "HEXAGON",
    "HEXATRADEX", "HEXT", "HFCL", "HGINFRA", "HGM", "HGS", "HIKAL", "HILINFRA", "HILTON", "HIMATSEIDE", "HINDALCO",
    "HINDCOMPOS", "HINDCON", "HINDCOPPER", "HINDOILEXP", "HINDPETRO", "HINDUNILVR", "HINDWAREAP", "HINDZINC",
    "HIRECT", "HISARMETAL", "HITECH", "HITECHCORP", "HITECHGEAR", "HLEGLAS", "HLVLTD", "HMAAGRO", "HMT", "HMVL",
    "HNDFDS", "HOMEFIRST", "HONASA", "HONAUT", "HONDAPOWER", "HPAL", "HPIL", "HPL", "HSCL", "HTMEDIA", "HUBTOWN",
    "HUDCO", "HUHTAMAKI", "HYBRIDFIN", "HYUNDAI", "IBULLSLTD", "ICDSLTD", "ICEMAKE", "ICICIAMC", "ICICIBANK",
    "ICICIGI", "ICICIPRULI", "ICIL", "ICRA", "IDBI", "IDEA", "IDEAFORGE", "IDFCFIRSTB", "IEX", "IFBAGRO", "IFBIND",
    "IFCI", "IFGLEXPOR", "IGARASHI", "IGCL", "IGIL", "IGL", "IGPL", "IIFL", "IIFLCAPS", "IITL", "IKIO", "IKS",
    "IL&FSENGG", "IL&FSTRANS", "IMAGICAA", "IMFA", "IMPAL", "INA", "INCREDIBLE", "INDBANK", "INDGN", "INDHOTEL",
    "INDIACEM", "INDIAGLYCO", "INDIAMART", "INDIANB", "INDIANCARD", "INDIANHUME", "INDIASHLTR", "INDIGO", "INDIGOPNTS",
    "INDIQUBE", "INDNIPPON", "INDOAMIN", "INDOBORAX", "INDOCO", "INDOFARM", "INDOMIM", "INDORAMA", "INDOSTAR",
    "INDOTECH", "INDOTHAI", "INDOUS", "INDOWIND", "INDPRUD", "INDRAMEDCO", "INDSWFTLAB", "INDTERRAIN", "INDUSINDBK",
    "INDUSTOWER", "INFOBEAN", "INFOMEDIA", "INFY", "INGERRAND", "INNOVACAP", "INNOVANA", "INNOVISION", "INOXGREEN",
    "INOXINDIA", "INOXWIND", "INSECTICID", "INSPIRISYS", "INTELLECT", "INTENTECH", "INTERARCH", "INTLCONV", "INVENTURE",
    "INVPRECQ", "IOB", "IOC", "IOLCP", "IONEXCHANG", "IPCALAB", "IPL", "IRB", "IRCON", "IRCTC", "IREDA", "IRFC",
    "IRIS", "IRISDOREME", "IRMENERGY", "ISFT", "ISGEC", "ISHANCH", "ITC", "ITCHOTELS", "ITDC", "ITI", "IVALUE", "IVC",
    "IVP", "IWP", "IXIGO", "IZMO", "J&KBANK", "JAGRAN", "JAGSNPHARM", "JAIBALAJI", "JAICORPLTD", "JAINREC",
    "JAIPURKURT", "JAMNAAUTO", "JARO", "JASH", "JAYAGROGN", "JAYBARMARU", "JAYKAY", "JAYNECOIND", "JAYSREETEA", "JBMA",
    "JETFREIGHT", "JGCHEM", "JHS", "JINDALPHOT", "JINDALPOLY", "JINDALSAW", "JINDALSTEL", "JINDRILL", "JINDWORLD",
    "JIOFIN", "JISLDVREQS", "JISLJALEQS", "JITFINFRA", "JKCEMENT", "JKIL", "JKIPL", "JKLAKSHMI", "JKPAPER", "JKTYRE",
    "JLHL", "JMA", "JMFINANCIL", "JNKINDIA", "JOCIL", "JPOLYINVST", "JPPOWER", "JSFB", "JSL", "JSLL", "JSWCEMENT",
    "JSWDULUX", "JSWENERGY", "JSWHL", "JSWINFRA", "JSWSTEEL", "JTEKTINDIA", "JTLIND", "JUBLCPL", "JUBLFOOD",
    "JUBLINGREA", "JUBLPHARMA", "JUNIPER", "JUSTDIAL", "JWL", "JYOTHYLAB", "JYOTICNC", "JYOTISTRUC", "KABRAEXTRU",
    "KAJARIACER", "KAKATCEM", "KALAMANDIR", "KALPATARU", "KALYANI", "KALYANIFRG", "KALYANKJIL", "KAMAHOLD", "KAMATHOTEL",
    "KAMDHENU", "KAMOPAINTS", "KANANIIND", "KANCHI", "KANORICHEM", "KANPRPLA", "KANSAINER", "KAPSTON", "KARMAENG",
    "KARURVYSYA", "KAUSHALYA", "KAVDEFENCE", "KAYA", "KAYNES", "KCP", "KCPSUGIND", "KDDL", "KEC", "KECL", "KEEPLEARN",
    "KEI", "KELLTONTEC", "KENNAMET", "KERNEX", "KESORAMIND", "KEYFINSERV", "KFINTECH", "KHADIM", "KHAICHEM",
    "KHAITANLTD", "KHANDSE", "KICL", "KILITCH", "KIMS", "KINGFA", "KIOCL", "KIRANVYPAR", "KIRIINDUS", "KIRLFER",
    "KIRLOSBROS", "KIRLOSENG", "KIRLOSIND", "KIRLPNU", "KISSHT", "KITEX", "KKCL", "KLBRENG-B", "KMEW", "KMSUGAR",
    "KNACK", "KNAGRI", "KNRCON", "KOHINOOR", "KOKUYOCMLN", "KOLTEPATIL", "KOPRAN", "KOTAKBANK", "KOTARISUG",
    "KOTHARIPET", "KOTHARIPRO", "KOTIC", "KOTYARK", "KOVAI", "KPEL", "KPIGREEN", "KPIL", "KPITTECH", "KPL", "KPRMILL",
    "KRBL", "KREBSBIO", "KRIDHANINF", "KRISHANA", "KRISHIVAL", "KRISHNADEF", "KRITI", "KRITIKA", "KRITINUT", "KRN",
    "KRONOX", "KROSS", "KRSNAA", "KRYSTAL", "KSB", "KSCL", "KSHINTL", "KSHITIJPOL", "KSL", "KSOLVES", "KSR", "KTKBANK",
    "KUANTUM", "KUSUMGAR", "KWIL", "LAGNAM", "LAHOTIOV", "LAKPRE", "LAL", "LALPATHLAB", "LAMBODHARA", "LANCORHOL",
    "LANDMARK", "LANDSMILL", "LAOPALA", "LASA", "LASERPOWER", "LATENTVIEW", "LATTEYS", "LAURUSLABS", "LAXMICOT",
    "LAXMIDENTL", "LAXMIINDIA", "LCCINFOTEC", "LCL", "LEMERITE", "LEMONTREE", "LENSKART", "LEXUS", "LFIC",
    "LGBBROSLTD", "LGEINDIA", "LGHL", "LIBAS", "LIBERTSHOE", "LICHSGFIN", "LICI", "LIKHITHA", "LINC", "LINCOLN",
    "LINDEINDIA", "LLOYDSENGG", "LLOYDSENT", "LLOYDSME", "LMW", "LODHA", "LOKESHMACH", "LORDSCHLO", "LOTUSDEV",
    "LOTUSEYE", "LOVABLE", "LOYALTEX", "LPDC", "LT", "LTF", "LTFOODS", "LTM", "LTTS", "LUMAXIND", "LUMAXTECH", "LUPIN",
    "LUXIND", "LXCHEM", "LYKALABS", "M&M", "M&MFIN", "MAANALU", "MACPOWER", "MADHAV", "MADHAVIPL", "MADHUCON",
    "MADRASFERT", "MAFATIND", "MAGADSUGAR", "MAGNUM", "MAHABANK", "MAHAPEXLTD", "MAHASTEEL", "MAHEPC", "MAHESHWARI",
    "MAHLIFE", "MAHLOG", "MAHSCOOTER", "MAHSEAMLES", "MAITHANALL", "MAJESAUT", "MALLCOM", "MALUPAPER", "MAMATA",
    "MANAKALUCO", "MANAKCOAT", "MANAKSIA", "MANAKSTEEL", "MANALIPETC", "MANAPPURAM", "MANBA", "MANCREDIT", "MANGALAM",
    "MANGLMCEM", "MANINDS", "MANINFRA", "MANKIND", "MANOMAY", "MANORAMA", "MANORG", "MANUGRAPH", "MANYAVAR",
    "MAPMYINDIA", "MARALOVER", "MARATHON", "MARICO", "MARINE", "MARKOLINES", "MARKSANS", "MARSONS", "MARUTI",
    "MASFIN", "MASKINVEST", "MASTEK", "MASTERTR", "MATRIMONY", "MAWANASUG", "MAXESTATES", "MAXHEALTH", "MAXIND",
    "MAYURUNIQ", "MAZDA", "MAZDOCK", "MBAPL", "MBEL", "MBLINFRA", "MCCHRLS-B", "MCL", "MCLEODRUSS", "MCLOUD", "MCX",
    "MEDANTA", "MEDIASSIST", "MEDICAMEQ", "MEDICO", "MEDPLUS", "MEESHO", "MEGASTAR", "MEIL", "MENNPIS", "MENONBE",
    "MEP", "MERCANTILE", "MERCURYEV", "METROBRAND", "METROGLOBL", "METROPOLIS", "MFML", "MFSL", "MGEL", "MGL",
    "MHLXMIRU", "MHRIL", "MICEL", "MIDHANI", "MIDWESTLTD", "MINDACORP", "MINDTECK", "MIRZAINT", "MITCON", "MITTAL",
    "MKPL", "MMFL", "MMP", "MMTC", "MMWL", "MOBIKWIK", "MODINATUR", "MODIRUBBER", "MODIS", "MODISONLTD", "MODTHREAD",
    "MOHITIND", "MOIL", "MOKSH", "MOL", "MOLDTECH", "MOLDTKPAC", "MONARCH", "MONEYBOXX", "MONTECARLO", "MOREPENLAB",
    "MOSCHIP", "MOTHERSON", "MOTILALOFS", "MOTISONS", "MOTOGENFIN", "MPHASIS", "MPSLTD", "MRF", "MRPL", "MSPL",
    "MSTCLTD", "MSUMI", "MTARTECH", "MTEDUCARE", "MTNL", "MUFIN", "MUFTI", "MUKANDLTD", "MUKKA", "MUKTAARTS",
    "MUNJALAU", "MUNJALSHOW", "MURUDCERA", "MUTHOOTCAP", "MUTHOOTFIN", "MUTHOOTMF", "MVGJL", "MWL", "NACLIND",
    "NAGREEKCAP", "NAGREEKEXP", "NAHARCAP", "NAHARINDUS", "NAHARPOLY", "NAHARSPING", "NAM-INDIA", "NARMADA",
    "NATCAPSUQ", "NATCOPHARM", "NATHBIOGEN", "NATIONALUM", "NATIONSTD", "NAUKRI", "NAVA", "NAVINFLUOR", "NAVKARCORP",
    "NAVKARURB", "NAVNETEDUL", "NAZARA", "NBCC", "NBIFIN", "NCC", "NCLIND", "NDGL", "NDL", "NDLVENTURE", "NDRAUTO",
    "NDTV", "NEAGI", "NECCLTD", "NECLIFE", "NELCAST", "NELCO", "NEOGEN", "NEPHROPLUS", "NESCO", "NESTLEIND",
    "NETWEB", "NETWORK18", "NEULANDLAB", "NEWGEN", "NEXTMEDIA", "NFL", "NGIL", "NGLFINE", "NH", "NHPC", "NIACL",
    "NIBE", "NIBL", "NIITLTD", "NIITMTS", "NILAINFRA", "NILASPACES", "NILE", "NILKAMAL", "NIMBSPROJ", "NINSYS",
    "NIPPOBATRY", "NIRAJ", "NIRAJISPAT", "NIRLON", "NITCO", "NITINSPIN", "NITIRAJ", "NITTAGELA", "NIVABUPA",
    "NKIND", "NLCINDIA", "NMDC", "NOCIL", "NOIDATOLL", "NORBTEAEXP", "NORTHARC", "NOVAAGRI", "NOVARTIND", "NPST",
    "NRAIL", "NRBBEARING", "NRL", "NSIL", "NSLNISP", "NTPC", "NTPCGREEN", "NUCLEUS", "NURECA", "NUVAMA", "NUVOCO",
    "NYKAA", "OAL", "OBCL", "OBEROIRLTY", "OCCLLTD", "ODIGMA", "OFSS", "OIL", "OILCOUNTUB", "OLAELEC", "OLECTRA",
    "OMAXAUTO", "OMAXE", "OMFREIGHT", "OMINFRAL", "OMNI", "OMPOWER", "ONELIFECAP", "ONEPOINT", "ONESOURCE", "ONGC",
    "ONIDA", "ONMOBILE", "ONWARDTEC", "OPTIEMUS", "ORBTEXP", "ORCHASP", "ORCHPHARMA", "ORICONENT", "ORIENTALTL",
    "ORIENTBELL", "ORIENTCEM", "ORIENTCER", "ORIENTELEC", "ORIENTHOT", "ORIENTLTD", "ORIENTPPR", "ORIENTTECH",
    "ORISSAMINE", "ORKLAINDIA", "ORTEL", "ORTINGLOBE", "OSIAHYPER", "OSWALAGRO", "OSWALGREEN", "OSWALPUMPS",
    "OSWALSEEDS", "PACEDIGITK", "PAGEIND", "PAISALO", "PAKKA", "PALASHSECU", "PALREDTEC", "PANACEABIO", "PANACHE",
    "PANAMAPET", "PANSARI", "PAR", "PARACABLES", "PARADEEP", "PARAGMILK", "PARAS", "PARASPETRO", "PARKHOSPS",
    "PARKHOTELS", "PARSVNATH", "PASHUPATI", "PASUPTAC", "PATANJALI", "PATELENG", "PATELRMART", "PATINTLOG",
    "PAUSHAKLTD", "PAVNAIND", "PAYTM", "PCBL", "PCJEWELLER", "PDMJEPAPER", "PDSL", "PEARLPOLY", "PENIND", "PENINLAND",
    "PERSISTENT", "PETRONET", "PFC", "PFIZER", "PFOCUS", "PFS", "PGEL", "PGHH", "PGHL", "PGIL", "PHOENIXLTD",
    "PICCADIL", "PIDILITIND", "PIGL", "PIIND", "PILANIINVS", "PILITA", "PINELABS", "PIONEEREMB", "PIONRINV",
    "PIRAMALFIN", "PITTIENG", "PIXTRANS", "PKTEA", "PLASTIBLEN", "PLATIND", "PLAZACABLE", "PML", "PNB", "PNBGILTS",
    "PNBHOUSING", "PNC", "PNCINFRA", "PNGJL", "PNGSREVA", "POCL", "PODDARMENT", "POKARNA", "POLICYBZR", "POLYCAB",
    "POLYMED", "POLYPLEX", "PONNIERODE", "POONAWALLA", "POWERGRID", "POWERICA", "POWERINDIA", "POWERMECH", "PPAP",
    "PPL", "PPLPHARMA", "PRABHA", "PRADPME", "PRAENG", "PRAJIND", "PRAKASH", "PRAKASHSTL", "PRAVEG", "PRAXIS",
    "PRECAM", "PRECOT", "PRECWIRE", "PREMCO", "PREMEXPLN", "PREMIER", "PREMIERENE", "PREMIERPOL", "PRESTIGE",
    "PRICOLLTD", "PRIMESECU", "PRIMO", "PRINCEPIPE", "PRITI", "PRITIKAUTO", "PRIVISCL", "PROSTARM", "PROTEAN",
    "PROZONER", "PRSMJOHNSN", "PRUDENT", "PRUDMOULI", "PSB", "PSPPROJECT", "PTC", "PTCIL", "PTL", "PUNJABCHEM",
    "PURVA", "PVP", "PVRINOX", "PVSL", "PWL", "PYRAMID", "QMSMEDI", "QPOWER", "QUADFUTURE", "QUESS", "QUICKHEAL",
    "QUINT", "RACE", "RACLGEAR", "RADAAN", "RADHIKAJWE", "RADIANTCMS", "RADICO", "RADIOCITY", "RAILTEL", "RAIN",
    "RAINBOW", "RAJESHEXPO", "RAJMET", "RAJOOENG", "RAJPALAYAM", "RAJRATAN", "RAJRILTD", "RAJSREESUG", "RAJTV",
    "RALLIS", "RAMANEWS", "RAMAPHO", "RAMASTEEL", "RAMBHAJO", "RAMCOCEM", "RAMCOIND", "RAMCOSYS", "RAMKY", "RAMRAT",
    "RANASUG", "RANEHOLDIN", "RATEGAIN", "RATNAMANI", "RATNAVEER", "RAYMOND", "RAYMONDLSL", "RAYMONDREL", "RBA",
    "RBLBANK", "RBZJEWEL", "RCF", "RCOM", "RECLTD", "REDINGTON", "REDTAPE", "REFEX", "REGAAL", "REGENCERAM",
    "RELAXO", "RELCHEMQ", "RELIABLE", "RELIANCE", "RELIGARE", "RELTD", "REMSONSIND", "RENUKA", "REPCOHOME",
    "REPL", "REPRO", "RESPONIND", "RETAIL", "RGL", "RHETAN", "RHFL", "RHIM", "RHL", "RICOAUTO", "RIIL", "RIR",
    "RISHABH", "RITCO", "RITES", "RKDL", "RKEC", "RKFORGE", "RKSWAMY", "RMC", "RMDRIP", "RML", "RNBDENIMS",
    "ROHLTD", "ROLEXRINGS", "ROLLT", "ROML", "ROSSARI", "ROSSELLIND", "ROSSTECH", "ROTO", "ROUTE", "RPEL",
    "RPGLIFE", "RPOWER", "RPPINFRA", "RPPL", "RPSGVENT", "RPTECH", "RRIL", "RRKABEL", "RSDFIN", "RSL", "RSSOFTWARE",
    "RSWM", "RSYSTEMS", "RTNINDIA", "RTNPOWER", "RUBFILA", "RUBICON", "RUBYMILLS", "RUCHINFRA", "RUCHIRA", "RUDRA",
    "RUPA", "RUSHIL", "RUSTOMJEE", "RVHL", "RVNL", "RVTH", "S&SPOWER", "SAATVIKGL", "SABEVENTS", "SADBHAV", "SADBHIN",
    "SADHNANIQ", "SAFARI", "SAGARDEEP", "SAGCEM", "SAGILITY", "SAHLIBHFI", "SAHYADRI", "SAIL", "SAILIFE", "SAIPARENT",
    "SAKAR", "SAKHTISUG", "SAKSOFT", "SAKUMA", "SALASAR", "SALONA", "SALSTEEL", "SALZERELEC", "SAMBHAAV", "SAMBHV",
    "SAMHI", "SAMMAANCAP", "SAMPANN", "SANATHAN", "SANDESH", "SANDHAR", "SANDUMA", "SANGAMIND", "SANGHVIMOV",
    "SANGINITA", "SANOFI", "SANOFICONR", "SANSERA", "SANSTAR", "SANWARIA", "SAPPHIRE", "SAPPL", "SARDAEN",
    "SAREGAMA", "SARLAPOLY", "SARVESHWAR", "SASKEN", "SATIA", "SATIN", "SAURASHCEM", "SAYAJIHOTL", "SBC", "SBCL",
    "SBFC", "SBGLP", "SBICARD", "SBIFUNDS", "SBILIFE", "SBIN", "SCANSTL", "SCHAEFFLER", "SCHAND", "SCHNEIDER",
    "SCI", "SCILAL", "SCODATUBES", "SCPL", "SDBL", "SEAMECLTD", "SECMARK", "SECURKLOUD", "SEDEMAC", "SEIL",
    "SEJALLTD", "SELMC", "SEMAC", "SENCO", "SENORES", "SEPC", "SERVOTECH", "SESHAPAPER", "SETCO", "SETL", "SETUINFRA",
    "SEYAIND", "SFL", "SGFIN", "SGIL", "SGL", "SGMART", "SHADOWFAX", "SHAH", "SHAHALLOYS", "SHAILY", "SHAKTIPUMP",
    "SHALBY", "SHALPAINTS", "SHANKARA", "SHANTI", "SHANTIGEAR", "SHANTIGOLD", "SHARDACROP", "SHARDAMOTR", "SHARDUL",
    "SHAREINDIA", "SHBAJRG", "SHEKHAWATI", "SHEMAROO", "SHILCTECH", "SHILPAMED", "SHINDL", "SHIVALIK", "SHIVAMAUTO",
    "SHIVAMILLS", "SHIVATEX", "SHIVAUM", "SHK", "SHOPERSTOP", "SHRADHA", "SHREDIGCEM", "SHREECEM", "SHREEJISPG",
    "SHREEPUSHK", "SHREERAMA", "SHRENIK", "SHREYANIND", "SHRIKRISH", "SHRINGARMS", "SHRIPISTON", "SHRIRAMFIN",
    "SHRIRAMPPS", "SHYAMCENT", "SHYAMMETL", "SHYAMTEL", "SICAGEN", "SICALLOG", "SIEMENS", "SIGACHI", "SIGIND",
    "SIGMA", "SIGMAADV", "SIGNATURE", "SIGNPOST", "SIKA", "SIKKO", "SIL", "SILGO", "SILINV", "SILLYMONKS",
    "SILVERTUC", "SIMBHALS", "SIMPLEXINF", "SINCLAIR", "SINDHUTRAD", "SINGERIND", "SINTERCOM", "SIRCA", "SIS",
    "SITINET", "SIYSIL", "SJS", "SJVN", "SKFINDIA", "SKFINDUS", "SKIPPER", "SKMEGGPROD", "SKYGOLD", "SMARTLINK",
    "SMARTWORKS", "SMCGLOBAL", "SMLMAH", "SMLT", "SMSPHARMA", "SNOWMAN", "SOBHA", "SOFTTECH", "SOLARA", "SOLARINDS",
    "SOLARWORLD", "SOLEX", "SOMANYCERA", "SOMATEX", "SOMICONVEY", "SONACOMS", "SONAL", "SONAMLTD", "SONATSOFTW",
    "SOTL", "SOUTHBANK", "SOUTHWEST", "SPAL", "SPANDANA", "SPARC", "SPCENET", "SPECIALITY", "SPECTRUM", "SPENCERS",
    "SPIC", "SPLIL", "SPLPETRO", "SPMLINFRA", "SPORTKING", "SRD", "SREEL", "SRF", "SRGHFL", "SRHHYPOLTD", "SRM",
    "SRTL", "SSDL", "SSWL", "STALLION", "STANLEY", "STAR", "STARCEMENT", "STARHEALTH", "STARPAPER", "STARTECK",
    "STCINDIA", "STEELCAS", "STEELCITY", "STEELXIND", "STEL", "STERTOOLS", "STLNETWORK", "STLTECH", "STOVEKRAFT",
    "STUDDS", "STYL", "STYLAMIND", "STYLEBAAZA", "STYRENIX", "SUBEXLTD", "SUBROS", "SUDARCOLOR", "SUDARSCHEM",
    "SUDEEPPHRM", "SUKHJITS", "SULA", "SUMEETINDS", "SUMICHEM", "SUMIT", "SUMMITSEC", "SUNCLAY", "SUNDARAM",
    "SUNDARMFIN", "SUNDRMBRAK", "SUNDRMFAST", "SUNDROP", "SUNFLAG", "SUNPHARMA", "SUNTECK", "SUNTV", "SUPERHOUSE",
    "SUPERSPIN", "SUPRAJIT", "SUPREME", "SUPREMEENG", "SUPREMEIND", "SUPREMEINF", "SUPRIYA", "SURAJEST", "SURAJLTD",
    "SURAKSHA", "SURANASOL", "SURANAT&P", "SURYALA", "SURYALAXMI", "SURYAROSNI", "SURYODAY", "SUTLEJTEX", "SUVEN",
    "SUVIDHAA", "SUYOG", "SUZLON", "SVLL", "SVPGLOB", "SWANCORP", "SWANDEF", "SWARAJENG", "SWELECTES", "SWIGGY",
    "SWSOLAR", "SYMPHONY", "SYNCOMF", "SYNGENE", "SYRMA", "SYSTMTXC", "TAALTECH", "TAINWALCHM", "TAJGVK", "TAKE",
    "TALBROAUTO", "TAMBOLIIN", "TANLA", "TARACHAND", "TARAPUR", "TARC", "TARIL", "TARMAT", "TARSONS", "TASTYBITE",
    "TATACAP", "TATACHEM", "TATACOMM", "TATACONSUM", "TATAELXSI", "TATAINVEST", "TATAPOWER", "TATASTEEL", "TATATECH",
    "TATVA", "TBOTEK", "TBZ", "TCC", "TCI", "TCIEXP", "TCIFINANCE", "TCPLPACK", "TCS", "TDPOWERSYS", "TEAMGTY",
    "TEAMLEASE", "TECHM", "TECHNOE", "TECHNVISN", "TECILCHEM", "TEGA", "TEJASNET", "TEMBO", "TENNIND", "TERASOFT",
    "TEXINFRA", "TEXMOPIPES", "TEXRAIL", "TFCILTD", "TFL", "TGBHOTELS", "THACKER", "THAKDEV", "THANGAMAYL",
    "THEINVEST", "THEJO", "THELEELA", "THEMISMED", "THERMAX", "THOMASCOOK", "THOMASCOTT", "THYROCARE", "TI", "TICL",
    "TIGERLOGS", "TIIL", "TIINDIA", "TIJARIA", "TIL", "TIMETECHNO", "TIMEX", "TIMKEN", "TINNARUBR", "TIPSFILMS",
    "TIPSMUSIC", "TIRUMALCHM", "TIRUPATIFL", "TITAGARH", "TITAN", "TMB", "TMCV", "TMPV", "TNPETRO", "TNPL",
    "TNTELE", "TOKYOPLAST", "TOLINS", "TORNTPHARM", "TORNTPOWER", "TOTAL", "TOUCHWOOD", "TPHQ", "TPLPLASTEH",
    "TRACXN", "TRANSPEK", "TRANSRAILL", "TRANSWORLD", "TRAVELFOOD", "TREEHOUSE", "TREJHARA", "TREL", "TRENT",
    "TRF", "TRIDENT", "TRIGYN", "TRITURBINE", "TRIVENI", "TRU", "TRUALT", "TSFINV", "TTKHLTCARE", "TTKPRESTIG",
    "TTL", "TTML", "TURTLEMINT", "TVSELECT", "TVSHLTD", "TVSMOTOR", "TVSSCS", "TVSSRICHAK", "TVTODAY", "TVVISION",
    "UBL", "UCAL", "UCOBANK", "UDS", "UEL", "UFBL", "UFLEX", "UFO", "UGARSUGAR", "UGROCAP", "UJJIVANSFB",
    "ULTRACEMCO", "ULTRAMAR", "UMAEXPORTS", "UMESLTD", "UMIYA-MRO", "UNICHEMLAB", "UNIDT", "UNIECOM", "UNIENTER",
    "UNIINFO", "UNIMECH", "UNIONBANK", "UNIPARTS", "UNITDSPR", "UNITECH", "UNITEDPOLY", "UNITEDTEA", "UNIVASTU",
    "UNIVCABLES", "UNIVPHOTO", "UNOMINDA", "UPL", "URAVIDEF", "URBANCO", "URJA", "USHAMART", "USK", "UTIAMC",
    "UTKARSHBNK", "UTLSOLAR", "UTTAMSUGAR", "UYFINCORP", "V2RETAIL", "VADILALIND", "VAIBHAVGBL", "VAISHALI",
    "VAKRANGEE", "VALIANTLAB", "VALIANTORG", "VAML", "VARDHACRLC", "VARDMNPOLY", "VARROC", "VASCONEQ", "VASWANI",
    "VBL", "VCL", "VEDL", "VEDPOWER", "VEEDOL", "VELJAN", "VENKEYS", "VENTIVE", "VENUSPIPES", "VENUSREM",
    "VERANDA", "VERTOZ", "VESUVIUS", "VETO", "VGL", "VGUARD", "VHL", "VHLTD", "VIDHIING", "VIDYAWIRES", "VIJAYA",
    "VIJIFIN", "VIKASECO", "VIKASLIFE", "VIKRAMSOLR", "VIKRAN", "VIMTALABS", "VINATIORGA", "VINCOFE", "VINDHYATEL",
    "VINEETLAB", "VINNY", "VINYLINDIA", "VIPCLOTHNG", "VIPIND", "VIPULLTD", "VIRINCHI", "VISACHROME", "VISAKAIND",
    "VISHNU", "VISHWARAJ", "VISL", "VITAL", "VIVIANA", "VIVIDHA", "VIVIMEDLAB", "VIYASH", "VLEGOV", "VLSFINANCE",
    "VMART", "VMM", "VMSTMT", "VOEPL", "VOGL", "VOLTAMP", "VOLTAS", "VPRPL", "VRAJ", "VRLLOG", "VSSL", "VSTIND",
    "VSTL", "VSTTILLERS", "VTL", "WAAREEENER", "WAAREEINDO", "WAAREERTL", "WABAG", "WAKEFIT", "WALCHANNAG", "WANBURY",
    "WCIL", "WEALTH", "WEBELSOLAR", "WEIZMANIND", "WEL", "WELCORP", "WELENT", "WELINV", "WELSPLSOL", "WELSPUNLIV",
    "WENDT", "WESTLIFE", "WEWIN", "WEWORK", "WHEELS", "WHIRLPOOL", "WILLAMAGOR", "WINDLAS", "WINDMACHIN", "WIPL",
    "WIPRO", "WOCKPHARMA", "WONDERLA", "WORTHPERI", "WPIL", "WSI", "WSTCSTPAPR", "XCHANGING", "XELPMOC",
    "XPROINDIA", "XTGLOBAL", "XTRANET", "YASHO", "YATHARTH", "YATRA", "YESBANK", "YUKEN", "ZAGGLE", "ZEEL",
    "ZEELEARN", "ZEEMEDIA", "ZENITHEXPO", "ZENITHSTL", "ZENSARTECH", "ZENTEC", "ZFCVINDIA", "ZFSTEERING", "ZIMLAB",
    "ZODIAC", "ZODIACLOTH", "ZOTA", "ZSARACOM", "ZUARI", "ZUARIIND", "ZYDUSLIFE", "ZYDUSWELL"
]

TICKERS = list(dict.fromkeys(TICKERS))

# The full universe comes from NSE's own lists of every listed equity (main board + SME), so a new listing is never
# missed; the list above is only the fallback when NSE cannot be reached.
NSE_LISTS = {
    "main board": ("https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv", {"EQ", "BE", "BZ"}),
    "SME":        ("https://nsearchives.nseindia.com/emerge/corporates/content/SME_EQUITY_L.csv", None),
}


def load_universe():
    syms, got = [], []
    for name, (url, series) in NSE_LISTS.items():
        try:
            r = requests.get(url, headers={"User-Agent": "Mozilla/5.0"}, timeout=30)
            r.raise_for_status()
            df = pd.read_csv(io.StringIO(r.text))
            df.columns = [c.strip().upper() for c in df.columns]
            if series and "SERIES" in df.columns:
                df = df[df["SERIES"].astype(str).str.strip().isin(series)]
            syms += df["SYMBOL"].astype(str).str.strip().tolist()
            got.append(f"{name} {len(df)}")
        except Exception as e:
            print(f"⚠️ NSE {name} list unavailable ({e}) - using the built-in list for it")
    snap = os.path.join(os.path.dirname(os.path.abspath(__file__)), "nse_universe.csv")
    if syms and len(got) == len(NSE_LISTS):
        pd.DataFrame({"SYMBOL": list(dict.fromkeys(syms))}).to_csv(snap, index=False)   # for runs where NSE is unreachable
    elif os.path.exists(snap):
        syms += pd.read_csv(snap)["SYMBOL"].astype(str).tolist()
        got.append(f"saved NSE list {len(syms)}")
    out = list(dict.fromkeys(syms + TICKERS)) if syms else list(TICKERS)
    print(f"📋 Universe: {len(out)} companies ({', '.join(got) or 'built-in list only'})")
    return out

# ==========================================
# HELPER FUNCTIONS
# ==========================================
def parse_num(text):
    if text is None:
        return ""
    t = str(text).replace(",", "").replace("₹", "").replace("%", "").replace("Cr.", "").strip()
    if t in ("", "-", "N/A", "--", "None", "null"):
        return ""
    try:
        val = float(t)
        return int(val) if val.is_integer() else val
    except ValueError:
        return ""

def calc_pct_change(curr, prev):
    # growth from a loss (prev < 0) is not a percentage anyone can read: "+183%" for a loss turning into a profit
    if curr == "" or prev == "" or curr is None or prev is None or prev <= 0:
        return ""
    try:
        return round(((curr - prev) / prev) * 100, 2)
    except Exception:
        return ""

def calc_delta(curr, prev):
    if curr == "" or prev == "" or curr is None or prev is None:
        return ""
    try:
        return round(curr - prev, 2)
    except Exception:
        return ""

def calc_cagr(start_val, end_val, years):
    if not start_val or not end_val or start_val <= 0 or end_val <= 0:
        return ""
    try:
        cagr = (math.pow(end_val / start_val, 1 / years) - 1) * 100
        return round(cagr, 2)
    except Exception:
        return ""

def normalize_key(key_str):
    return re.sub(r'[^a-z0-9]', '', str(key_str).lower())


PERIOD_RE = re.compile(r"^[A-Z][a-z]{2} \d{4}$")          # "Mar 2026" - a real period, not "TTM"
LABEL_ALIASES = {"Borrowing": "Borrowings"}                 # Screener spells it "Borrowing" for lenders
STALE_DAYS = 200                                            # a latest quarter older than this = a stale page
STALE_YEAR_DAYS = 730                                       # a latest annual result older than this = stale (AU Bank's
                                                            # consolidated page has current quarters but years to 2017)
REQUEST_PAUSE_S = 1.0                                       # pause between Screener requests


class Throttled(Exception):
    pass


def _clean_period(text):
    """'Mar 2015\\n  (S)' -> 'Mar 2015' (Screener marks standalone years inside a consolidated table with (S))."""
    return " ".join(str(text).replace("(S)", " ").split())


def _parse_period(label):
    try:
        return datetime.strptime(label, "%b %Y").date()
    except (TypeError, ValueError):
        return None


def _latest_period(soup, section_id):
    sec = soup.find("section", id=section_id)
    tbl = sec.find("table") if sec else None
    if not tbl:
        return None
    dates = [_parse_period(_clean_period(th.get_text())) for th in tbl.select("thead tr th")[1:]]
    dates = [d for d in dates if d]
    return max(dates) if dates else None


def _same_period_last_year(periods, current):
    """The column labelled one year before `current` ('Sep 2026' -> 'Sep 2025'), or {} if it is not there."""
    d = _parse_period(current.get("Period")) if current else None
    if not d:
        return {}
    want = f"{d:%b} {d.year - 1}"
    exact = next((p for p in periods if p.get("Period") == want), None)
    if exact is not None:
        return exact
    # an off-cycle column (PTCIL's shareholding has an extra 'Oct 2026'): the column closest to a year earlier
    near = [(abs((d - pd_).days - 365), p) for p in periods
            for pd_ in [_parse_period(p.get("Period"))] if pd_ and 300 <= (d - pd_).days <= 430]
    return min(near, key=lambda x: x[0])[1] if near else {}

# ==========================================
# SCREENER SCRAPER CLASS
# ==========================================
def _has_ratios(soup):
    """True when the page's top-ratio boxes carry numbers (Market Cap has digits)."""
    for li in soup.select("#top-ratios li"):
        name = li.select_one(".name")
        if name and normalize_key(name.get_text(strip=True)) == "marketcap":
            val = li.select_one(".value, .number")
            return bool(val and re.search(r"\d", val.get_text()))
    return False


_SECTOR_NAMES = None
def _classification(soup):
    """NSE's 4-level industry classification as Screener shows it on the company page: the page links the Industry
    and Sub-industry (/market/IN02/IN0201/IN020102/IN020102001/); the two upper levels are named from
    nse_sector_names.json (read once from screener.in/market/)."""
    global _SECTOR_NAMES
    if _SECTOR_NAMES is None:
        try:
            with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "nse_sector_names.json"), encoding="utf-8") as f:
                _SECTOR_NAMES = json.load(f)
        except Exception:
            _SECTOR_NAMES = {}
    out = {"Macro Sector": "", "Sector": "", "Industry": "", "Sub-industry": ""}
    for a in soup.select('a[href^="/market/IN"]'):
        parts = [x for x in a.get("href", "").split("/") if x.startswith("IN")]
        name = a.get_text(" ", strip=True)
        if len(parts) >= 2:
            out["Macro Sector"] = _SECTOR_NAMES.get(parts[0], parts[0])
            out["Sector"] = _SECTOR_NAMES.get(parts[1], parts[1])
        if len(parts) == 3:
            out["Industry"] = name
        elif len(parts) == 4:
            out["Sub-industry"] = name
    for k, v in out.items():
        if not v:
            out[k] = "n/a: not classified by NSE"
    return out


def _fill_gaps(row, ctx):
    """Every cell gets a value or the reason it cannot have one ('n/a: ...'), never a silent blank. Values that can
    be worked out from the page are worked out (P/E from market cap and trailing profit, ROE / ROCE from the latest
    year); the rest say why: loss-making, too few years of results, bank / NBFC, negative net worth."""
    fin, years = ctx["financial"], ctx["years"]
    n_years = len(years)
    first_fy = years[0] if years else "?"
    num = lambda v: isinstance(v, (int, float))

    def networth(label):
        b = ctx["bs"].get(label)
        return None if b is None else (b.get("Equity Capital") or 0) + (b.get("Reserves") or 0)

    if row["Market Cap (Cr)"] in ("", None):
        row["Market Cap (Cr)"] = "n/a: no market cap on Screener (suspended?)"
    if row["P/E"] in ("", None) and ctx.get("pe_shown"):
        # Screener shows the P/E field but leaves it empty: its trailing profit is a loss, or a profit made only of
        # one-off gains (Vodafone Idea, Mar 2026). Our own market cap / 4-quarter sum would give a meaningless P/E.
        row["P/E"] = "n/a: Screener shows no P/E (loss-making, or profit only from one-off gains)"
    if row["P/E"] in ("", None):
        tp = ctx["ttm_profit"]
        if num(tp) and tp <= 0:
            row["P/E"] = "n/a: loss-making (trailing 12 months)"
        elif num(tp) and num(row["Market Cap (Cr)"]):
            row["P/E"] = round(row["Market Cap (Cr)"] / tp, 1)
        else:
            row["P/E"] = "n/a: no trailing profit figure"
    last_nw = networth(years[-1]) if years else None
    if row["P/B"] in ("", None):
        row["P/B"] = "n/a: negative net worth" if num(last_nw) and last_nw <= 0 else "n/a: no book value"
    if row["ROE %"] in ("", None):
        row["ROE %"] = row["ROE FY0"] if num(row.get("ROE FY0")) else (
            "n/a: negative net worth" if num(last_nw) and last_nw <= 0 else "n/a: not reported")
    if row["ROCE %"] in ("", None):
        row["ROCE %"] = row["ROCE FY0"] if num(row.get("ROCE FY0")) else "n/a: not reported"
    if row["D/E"] in ("", None):
        row["D/E"] = "n/a: negative net worth" if num(last_nw) and last_nw <= 0 else "n/a: no balance sheet"
    for col, (cur, base) in ctx["pairs"].items():
        if row[col] in ("", None):
            if not num(cur):
                row[col] = "n/a: no latest quarter"
            elif not num(base):
                row[col] = "n/a: no comparison quarter (recently listed)"
            else:
                row[col] = "n/a: comparison quarter was a loss or zero"
    for col in ("Latest Rev (Cr)", "Latest Profit (Cr)"):
        if row[col] in ("", None):
            row[col] = "n/a: no quarterly results"
    if row["OPM %"] in ("", None):
        row["OPM %"] = "n/a: not reported"
    for k in ("FII Chg QoQ", "FII Chg YoY", "DII Chg QoQ", "DII Chg YoY", "Promoter Chg QoQ", "Promoter Chg YoY"):
        if row[k] in ("", None):
            row[k] = "n/a: no shareholding a quarter / a year earlier" if ctx["quarters"] else "n/a: no shareholding data"
    for nm in ("Sales", "Profit"):
        for k, yrs in (("10Y", 10), ("5Y", 5), ("3Y", 3), ("TTM", 1)):
            col = f"{nm} CAGR {k} %"
            if row[col] in ("", None):
                if k != "TTM" and n_years - 1 < yrs:
                    row[col] = f"n/a: results only from {first_fy}"
                elif k == "TTM" and len(ctx["quarters"]) < 8:
                    row[col] = "n/a: fewer than 8 quarters of results"
                elif nm in ctx.get("ranges", ()):
                    row[col] = "n/a: Screener gives no figure for this period"
                else:
                    row[col] = "n/a: loss (or zero) in start or latest year"
    if row.get("ROA %") in ("", None):
        row["ROA %"] = "n/a: no balance sheet" if not ctx["bs"] else "n/a: loss or not reported"
    for m in ("ROCE", "ROE", "ROA", "OPM", "Sales", "Profit"):
        for i in range(6):
            col = f"{m} FY{'0' if i == 0 else '-' + str(i)}"
            if row.get(col) in ("", None):
                lbl = years[-1 - i] if i < n_years else None
                if lbl is None:
                    row[col] = f"n/a: results only from {first_fy}"
                elif m in ("ROCE", "ROE") and num(networth(lbl)) and networth(lbl) <= 0:
                    row[col] = "n/a: negative net worth"
                elif m in ("ROCE", "ROE", "ROA") and lbl not in ctx["bs"]:
                    row[col] = "n/a: no balance sheet that year"
                else:
                    row[col] = "n/a: not reported that year"
        if m != "ROA" and row.get(f"{m} Trend") in ("", None):
            row[f"{m} Trend"] = "n/a: fewer than 3 years"
    return row


class ScreenerFetcher:
    def __init__(self):
        self.session = requests.Session()
        self.session.headers.update({
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
            "Referer": "https://www.screener.in/login/",
        })

    def login(self):
        if not (SCREENER_EMAIL and SCREENER_PASSWORD):
            print("⚠️ No SCREENER_EMAIL / SCREENER_PASSWORD in .env.screener - guest mode")
            return
        try:
            login_page = self.session.get("https://www.screener.in/login/", timeout=15)
            soup = BeautifulSoup(login_page.text, "html.parser")
            csrf_input = soup.find("input", {"name": "csrfmiddlewaretoken"})
            
            if not csrf_input:
                return
                
            csrf_token = csrf_input["value"]
            payload = {
                "csrfmiddlewaretoken": csrf_token,
                "username": SCREENER_EMAIL,
                "password": SCREENER_PASSWORD,
            }
            headers = {
                "Referer": "https://www.screener.in/login/",
                "X-CSRFToken": csrf_token,
            }
            
            resp = self.session.post("https://www.screener.in/login/", data=payload, headers=headers, timeout=15)
            if "logout" in resp.text.lower() or resp.url == "https://www.screener.in/":
                print("🔒 Authenticated with Screener!")
        except Exception as e:
            print(f"⚠️ Guest fallback mode ({e})")

    def _get(self, url):
        """GET with a polite back-off when Screener throttles (HTTP 429) or errors (5xx). Raises Throttled if it
        still refuses, so the company is retried in the second pass instead of silently disappearing."""
        for attempt in range(4):
            resp = self.session.get(url, timeout=20)
            if resp.status_code == 429 or resp.status_code >= 500:
                wait = resp.headers.get("Retry-After", "")
                time.sleep(int(wait) if wait.isdigit() else 30 * (attempt + 1))
                continue
            return resp
        raise Throttled(f"HTTP {resp.status_code} after 4 tries")

    def _page(self, nse_symbol):
        """The consolidated page, unless it is missing or stale (some companies stopped publishing consolidated
        results years ago; their consolidated page still exists but ends in an old quarter): then the standalone
        page, whichever has the most recent quarter."""
        cons = self._get(f"https://www.screener.in/company/{nse_symbol}/consolidated/")
        cons_soup = None
        if cons.status_code == 200 and "consolidated" in cons.url:
            cons_soup = BeautifulSoup(cons.text, "html.parser")
            # A company without subsidiaries still has a consolidated page, but its ratio boxes are empty
            # ("Market Cap ₹ Cr."): such a page is never used, whatever its tables show.
            if not _has_ratios(cons_soup):
                cons_soup = None
            else:
                last = _latest_period(cons_soup, "quarters")
                last_y = _latest_period(cons_soup, "profit-loss")
                if (last and (date.today() - last).days <= STALE_DAYS
                        and last_y and (date.today() - last_y).days <= STALE_YEAR_DAYS):
                    return cons_soup, "consolidated"
        time.sleep(REQUEST_PAUSE_S)
        std = self._get(f"https://www.screener.in/company/{nse_symbol}/")
        if std.status_code != 200:
            return (cons_soup, "consolidated") if cons_soup else (None, None)
        std_soup = BeautifulSoup(std.text, "html.parser")
        # consolidated only if it is at least as current as standalone in BOTH quarterly and yearly results
        lp = lambda s, sec: _latest_period(s, sec) or date.min
        if (cons_soup and lp(cons_soup, "quarters") > lp(std_soup, "quarters")
                and lp(cons_soup, "profit-loss") >= lp(std_soup, "profit-loss")):
            return cons_soup, "consolidated"
        return std_soup, "standalone"

    def fetch_stock(self, nse_symbol):
        soup, basis = self._page(nse_symbol)
        if soup is None:
            return None

        ratios = {}
        for li in soup.select("#top-ratios li, .company-ratios li"):
            name = li.select_one(".name")
            val = li.select_one(".value, .number")
            if name and val:
                key = normalize_key(name.get_text(strip=True))
                ratios[key] = val.get_text(strip=True)

        def get_clean_table(section_id):
            sec = soup.find("section", id=section_id)
            if not sec or not sec.find("table"):
                return [], []
            
            table = sec.find("table")
            headers = [_clean_period(th.get_text()) for th in table.select("thead tr th")][1:]

            rows = {}
            for tr in table.select("tbody tr"):
                tds = tr.find_all("td")
                if not tds:
                    continue
                raw_label = tds[0].get_text()
                clean_label = " ".join(re.sub(r'[\+\n\r\t]', '', raw_label).split()).strip()
                clean_label = LABEL_ALIASES.get(clean_label, clean_label)   # banks: "Borrowing" -> "Borrowings"
                vals = [parse_num(td.get_text(strip=True)) for td in tds[1:]]
                rows[clean_label] = vals

            periods = []
            for idx in range(len(headers)):
                p_data = {"Period": headers[idx]}
                for metric, val_list in rows.items():
                    if idx < len(val_list):
                        p_data[metric] = val_list[idx]
                periods.append(p_data)
            return headers, periods

        _, quarters = get_clean_table("quarters")
        _, shareholding = get_clean_table("shareholding")
        _, balance_sheet = get_clean_table("balance-sheet")
        _, pnl_all = get_clean_table("profit-loss")
        _, ratio_tbl = get_clean_table("ratios")

        # Full financial years only. Screener's P&L ends with a "TTM" column and its balance sheet often ends with a
        # half-year column (e.g. "Sep 2026"); taking the last column of each paired TTM profits with a half-year
        # balance sheet. Years are matched by their label ("Mar 2026") instead of by position.
        yearly_pnl = [p for p in pnl_all if PERIOD_RE.match(p["Period"])]
        bs_by_year = {p["Period"]: p for p in balance_sheet if PERIOD_RE.match(p["Period"])}
        ratio_by_year = {p["Period"]: p for p in ratio_tbl if PERIOD_RE.match(p["Period"])}
        is_financial = any("Financing Profit" in p for p in quarters + yearly_pnl)   # banks, NBFCs, housing finance

        # the same quarter a year earlier, found by its label (not 4 columns back, which breaks on gaps)
        curr_q = quarters[-1] if len(quarters) >= 1 else {}
        prev_q = quarters[-2] if len(quarters) >= 2 else {}
        yoy_q  = _same_period_last_year(quarters, curr_q)

        def first(p, *keys):                 # first value that is a number (0 is a value, not "missing")
            for k in keys:
                v = p.get(k)
                if isinstance(v, (int, float)):
                    return v
            return None

        rev_curr  = first(curr_q, "Sales", "Revenue")
        rev_prev  = first(prev_q, "Sales", "Revenue")
        rev_yoy   = first(yoy_q, "Sales", "Revenue")

        prof_curr = first(curr_q, "Net Profit", "Profit after tax")
        prof_prev = first(prev_q, "Net Profit", "Profit after tax")
        prof_yoy  = first(yoy_q, "Net Profit", "Profit after tax")

        curr_sh = shareholding[-1] if len(shareholding) >= 1 else {}
        prev_sh = shareholding[-2] if len(shareholding) >= 2 else {}
        yoy_sh  = _same_period_last_year(shareholding, curr_sh)

        # Screener leaves a holder row out when that holding is zero: a quarter that is in the table but has no
        # FII row had 0% FIIs (not "unknown").
        def _held(sh, k):
            if not sh:
                return None
            v = sh.get(k)
            return v if isinstance(v, (int, float)) else 0.0
        fii_curr, fii_prev, fii_yoy = _held(curr_sh, "FIIs"), _held(prev_sh, "FIIs"), _held(yoy_sh, "FIIs")
        dii_curr, dii_prev, dii_yoy = _held(curr_sh, "DIIs"), _held(prev_sh, "DIIs"), _held(yoy_sh, "DIIs")

        cagr = {
            "Sales 10Y": "", "Sales 5Y": "", "Sales 3Y": "", "Sales TTM": "",
            "Profit 10Y": "", "Profit 5Y": "", "Profit 3Y": "", "Profit TTM": ""
        }

        ranges_found = set()                 # "Sales" / "Profit": Screener published that box
        for table in soup.select(".ranges-table"):
            th = table.find("th")
            if not th:
                continue
            hdr = th.get_text(strip=True).lower()
            is_sales = "sales" in hdr
            is_profit = "profit" in hdr
            
            if not (is_sales or is_profit):
                continue

            for tr in table.find_all("tr"):
                tds = tr.find_all("td")
                if len(tds) == 2:
                    # "10 Years:" -> "10Y" (a space left in the label, "10 Y", used to drop Screener's figure)
                    lbl = re.sub(r"\s+", "", tds[0].get_text(strip=True).replace(":", "").replace("Years", "Y").replace("Year", "Y"))
                    val = parse_num(tds[1].get_text(strip=True))
                    if is_sales:
                        cagr[f"Sales {lbl}"] = val; ranges_found.add("Sales")
                    elif is_profit:
                        cagr[f"Profit {lbl}"] = val; ranges_found.add("Profit")

        if yearly_pnl and len(yearly_pnl) >= 2:
            latest_pnl = yearly_pnl[-1]
            latest_sales = latest_pnl.get("Sales") or latest_pnl.get("Revenue")
            latest_prof = latest_pnl.get("Net Profit") or latest_pnl.get("Profit after tax")

            for yrs in [3, 5, 10]:
                if len(yearly_pnl) > yrs:
                    hist = yearly_pnl[-(yrs + 1)]
                    h_sales = hist.get("Sales") or hist.get("Revenue")
                    h_prof  = hist.get("Net Profit") or hist.get("Profit after tax")
                    
                    if "Sales" not in ranges_found and cagr.get(f"Sales {yrs}Y") in ("", None):
                        cagr[f"Sales {yrs}Y"] = calc_cagr(h_sales, latest_sales, yrs)
                    if "Profit" not in ranges_found and cagr.get(f"Profit {yrs}Y") in ("", None):
                        cagr[f"Profit {yrs}Y"] = calc_cagr(h_prof, latest_prof, yrs)

        de_ratio = parse_num(ratios.get("debttoequity"))
        if de_ratio == "" and balance_sheet:
            latest_bs = balance_sheet[-1]            # the latest balance sheet, half-year included: D/E is a level
            borrowings = latest_bs.get("Borrowings") or 0
            equity = (latest_bs.get("Equity Capital") or 0) + (latest_bs.get("Reserves") or 0)
            if equity > 0:
                de_ratio = round(borrowings / equity, 2)

        pb_val = parse_num(ratios.get("pricetobookvalue") or ratios.get("pricetobook"))
        if pb_val == "":
            c_price = parse_num(ratios.get("currentprice"))
            b_val   = parse_num(ratios.get("bookvalue"))
            if c_price and b_val:
                pb_val = round(c_price / b_val, 2)

        # ======================================================================
        # IMPROVEMENT SIGNALS  -  multi-year (up to 6y) trends, not one-off YoY.
        # Each metric gets a 6-year annual series + a "sustained up" flag that
        # only fires when it rose across MOST years and is net higher than 6y ago.
        # ======================================================================
        def _get(period, *keys):
            for k in keys:
                v = period.get(k)
                if isinstance(v, (int, float)):
                    return v
            return None

        NYEARS = 6

        # annual ROCE / ROE from fundamentals, per FY (newest first)
        #   ROCE = (PBT + Interest) / (Equity + Reserves + Borrowings)
        #   ROE  =  Net Profit      / (Equity + Reserves)
        #   Banks / NBFCs: no ROCE (their interest cost is the business, so PBT + interest over capital means
        #   nothing - it showed 30-45% for housing-finance companies); ROE is kept.
        # Same conventions as Screener's own figures (checked against its pages, Dec 2026):
        #   ROCE: Screener's ratios table ("ROCE %" per year); if missing, (PBT + interest) / average capital employed
        #   ROE : profit for shareholders (EPS x shares; leaves out minority interest) / average equity
        _fv = parse_num(ratios.get("facevalue"))
        _prev_bs, _last_bs = {}, None                               # previous year's balance sheet, in P&L order
        for _p in yearly_pnl:
            if _p["Period"] in bs_by_year:
                _prev_bs[_p["Period"]] = _last_bs
                _last_bs = bs_by_year[_p["Period"]]
        def _roce_roe_year(i):
            if len(yearly_pnl) < i:
                return (None, None, None)
            _p = yearly_pnl[-i]
            _b = bs_by_year.get(_p["Period"])        # the balance sheet of the SAME year
            if _b is None:
                return (None, None, None)
            _pb = _prev_bs.get(_p["Period"]) or _b
            pbt = _get(_p, "Profit before tax", "Profit Before Tax")
            interest = _get(_p, "Interest") or 0
            npf = _get(_p, "Net Profit", "Profit after tax")
            eps = _get(_p, "EPS in Rs")
            eq = lambda bb: (bb.get("Equity Capital") or 0) + (bb.get("Reserves") or 0)
            eqres = (eq(_b) + eq(_pb)) / 2 if eq(_pb) > 0 else eq(_b)
            # capital employed; for a bank / NBFC deposits are borrowed capital too (Screener's own ROCE does the
            # same: Capri Global FY26 (1,257 + 1,730) / 25,598 = 11.7%, Karur Vysya 7.6%)
            debt = lambda bb: (bb.get("Borrowings") or 0) + ((bb.get("Deposits") or 0) if is_financial else 0)
            ce = eqres + (debt(_b) + debt(_pb)) / 2
            own = None
            if isinstance(eps, (int, float)) and isinstance(_fv, (int, float)) and _fv > 0 and _b.get("Equity Capital"):
                own = eps * _b["Equity Capital"] / _fv
                if isinstance(npf, (int, float)) and npf > 0 and not (0.3 * npf <= own <= 1.5 * npf):
                    own = None                       # share count changed (split / bonus): fall back to net profit
            prof = own if own is not None else npf
            roce_s = (ratio_by_year.get(_p["Period"]) or {}).get("ROCE %")
            if isinstance(roce_s, (int, float)):
                roce = roce_s
            else:
                roce = round((pbt + interest) / ce * 100, 2) if isinstance(pbt, (int, float)) and ce > 0 else None
            roe = round(prof / eqres * 100, 2) if isinstance(prof, (int, float)) and eqres > 0 else None
            # ROA = net profit / average total assets: the lender measure (banks ~1-2%, NBFCs ~2-4%)
            ta = [x for x in (_b.get("Total Assets"), _pb.get("Total Assets")) if isinstance(x, (int, float)) and x > 0]
            roa = round(npf / (sum(ta) / len(ta)) * 100, 2) if isinstance(npf, (int, float)) and ta else None
            return (roce, roe, roa)

        roce_ser = [_roce_roe_year(i)[0] for i in range(1, NYEARS + 1)]
        roe_ser  = [_roce_roe_year(i)[1] for i in range(1, NYEARS + 1)]
        roa_ser  = [_roce_roe_year(i)[2] for i in range(1, NYEARS + 1)]
        # borrowings (and, for lenders, deposits) at each year end, matched to the P&L year by its label
        def _bs_series(key):
            out = []
            for i in range(1, NYEARS + 1):
                _b = bs_by_year.get(yearly_pnl[-i]["Period"]) if len(yearly_pnl) >= i else None
                out.append(((_b.get(key) or 0) if key == "Borrowings" else _b.get(key)) if _b else None)
            return out
        debt_ser = _bs_series("Borrowings")
        dep_ser  = _bs_series("Deposits") if is_financial else [None] * NYEARS

        # annual OPM / Sales / Profit series (newest first)
        def _annual_series(*keys):
            return [(_get(yearly_pnl[-i], *keys) if len(yearly_pnl) >= i else None)
                    for i in range(1, NYEARS + 1)]
        opm_ser    = _annual_series("OPM %", "Financing Margin %")
        sales_ser  = _annual_series("Sales", "Revenue")
        profit_ser = _annual_series("Net Profit", "Profit after tax")

        # sustained-uptrend test: rose in most YoY steps AND net higher than the
        # start of the window (allows one dip). Needs >=3 usable data points.
        def _trend(ser_newest_first):
            vals = [v for v in reversed(ser_newest_first) if isinstance(v, (int, float))]
            n = len(vals) - 1
            if n < 2:
                return (0, max(n, 0), False)
            ups = sum(1 for a, b in zip(vals, vals[1:]) if b > a)
            improving = (ups >= (n - 1)) and (vals[-1] > vals[0])
            return (ups, n, improving)

        roce_up, roce_n, f_roce = _trend(roce_ser)
        roe_up, roe_n, f_roe = _trend(roe_ser)
        opm_up, opm_n, f_opm = _trend(opm_ser)
        sales_up, sales_n, f_sales = _trend(sales_ser)
        profit_up, profit_n, f_profit = _trend(profit_ser)

        # FII stake direction (point-in-time, from shareholding)
        _fq = calc_delta(fii_curr, fii_prev); _fyv = calc_delta(fii_curr, fii_yoy)
        f_fiiq = isinstance(_fq, (int, float)) and _fq > 0
        f_fiiy = isinstance(_fyv, (int, float)) and _fyv > 0

        _flags = [f_roce, f_roe, f_opm, f_sales, f_profit, f_fiiq, f_fiiy]
        improve_score = sum(1 for _f in _flags if _f)
        all_improving = all(_flags)

        def YN(b):
            return "YES" if b else ""
        def _c(v):
            return v if isinstance(v, (int, float)) else ""
        def _tl(up, n):
            return f"{up}/{n} up" if n else ""

        row = {
            "Symbol":               nse_symbol,
            "Market Cap (Cr)":      parse_num(ratios.get("marketcap")),
            "P/E":                  parse_num(ratios.get("stockpe") or ratios.get("pe")),
            "P/B":                  pb_val,
            "ROE %":                parse_num(ratios.get("roe") or ratios.get("returnonequity")),
            "ROCE %":               parse_num(ratios.get("roce") or ratios.get("returnoncapitalemployed")),
            "D/E":                  de_ratio,
            "Latest Rev (Cr)":      rev_curr if rev_curr is not None else "",
            "Rev Growth QoQ %":     calc_pct_change(rev_curr, rev_prev),
            "Rev Growth YoY %":     calc_pct_change(rev_curr, rev_yoy),
            "Latest Profit (Cr)":   prof_curr if prof_curr is not None else "",
            "Profit Growth QoQ %":  calc_pct_change(prof_curr, prof_prev),
            "Profit Growth YoY %":  calc_pct_change(prof_curr, prof_yoy),
            "OPM %":                _c(first(curr_q, "OPM %", "Financing Margin %")),
            "Promoter %":           parse_num(ratios.get("promoterholding")) or curr_sh.get("Promoters", ""),
            "FII Chg QoQ":          calc_delta(fii_curr, fii_prev),
            "FII Chg YoY":          calc_delta(fii_curr, fii_yoy),
            "DII Chg QoQ":          calc_delta(dii_curr, dii_prev),
            "DII Chg YoY":          calc_delta(dii_curr, dii_yoy),
            "Sales CAGR 10Y %":     cagr.get("Sales 10Y", ""),
            "Sales CAGR 5Y %":      cagr.get("Sales 5Y", ""),
            "Sales CAGR 3Y %":      cagr.get("Sales 3Y", ""),
            "Sales CAGR TTM %":     cagr.get("Sales TTM", ""),
            "Profit CAGR 10Y %":    cagr.get("Profit 10Y", ""),
            "Profit CAGR 5Y %":     cagr.get("Profit 5Y", ""),
            "Profit CAGR 3Y %":     cagr.get("Profit 3Y", ""),
            "Profit CAGR TTM %":    cagr.get("Profit TTM", ""),
            # ---- 6-year history + SUSTAINED-improvement flags ----
            "ROCE FY0":  _c(roce_ser[0]), "ROCE FY-1": _c(roce_ser[1]), "ROCE FY-2": _c(roce_ser[2]),
            "ROCE FY-3": _c(roce_ser[3]), "ROCE FY-4": _c(roce_ser[4]), "ROCE FY-5": _c(roce_ser[5]),
            "ROCE Trend": _tl(roce_up, roce_n), "ROCE Improving": YN(f_roce),
            "ROE FY0":  _c(roe_ser[0]), "ROE FY-1": _c(roe_ser[1]), "ROE FY-2": _c(roe_ser[2]),
            "ROE FY-3": _c(roe_ser[3]), "ROE FY-4": _c(roe_ser[4]), "ROE FY-5": _c(roe_ser[5]),
            "ROE Trend": _tl(roe_up, roe_n), "ROE Improving": YN(f_roe),
            "OPM FY0":  _c(opm_ser[0]), "OPM FY-1": _c(opm_ser[1]), "OPM FY-2": _c(opm_ser[2]),
            "OPM FY-3": _c(opm_ser[3]), "OPM FY-4": _c(opm_ser[4]), "OPM FY-5": _c(opm_ser[5]),
            "OPM Trend": _tl(opm_up, opm_n), "OPM Improving": YN(f_opm),
            "Sales FY0":  _c(sales_ser[0]), "Sales FY-1": _c(sales_ser[1]), "Sales FY-2": _c(sales_ser[2]),
            "Sales FY-3": _c(sales_ser[3]), "Sales FY-4": _c(sales_ser[4]), "Sales FY-5": _c(sales_ser[5]),
            "Sales Trend": _tl(sales_up, sales_n), "Sales Improving": YN(f_sales),
            "Profit FY0":  _c(profit_ser[0]), "Profit FY-1": _c(profit_ser[1]), "Profit FY-2": _c(profit_ser[2]),
            "Profit FY-3": _c(profit_ser[3]), "Profit FY-4": _c(profit_ser[4]), "Profit FY-5": _c(profit_ser[5]),
            "Profit Trend": _tl(profit_up, profit_n), "Profit Improving": YN(f_profit),
            "FII Up QoQ":     YN(f_fiiq),
            "FII Up YoY":     YN(f_fiiy),
            "Improve Score":  improve_score,
            "ALL IMPROVING":  YN(all_improving),
            # ---- where the numbers come from, so any row can be checked against Screener ----
            "Results Basis":  basis,                                   # consolidated / standalone
            "Latest Quarter": curr_q.get("Period", ""),
            "Latest FY":      yearly_pnl[-1]["Period"] if yearly_pnl else "",
            "Financial Co":   YN(is_financial),                         # bank / NBFC: no ROCE
            "Fetched":        date.today().isoformat(),
            "Name":           (soup.find("h1").get_text(" ", strip=True) if soup.find("h1") else nse_symbol),
            **_classification(soup),
            # added Dec 2026: total borrowings (latest balance sheet) and the promoter holding's change
            "Debt (Cr)":        (balance_sheet[-1].get("Borrowings") or 0) if balance_sheet else "n/a: no balance sheet",
            "Promoter Chg QoQ": calc_delta(_held(curr_sh, "Promoters"), _held(prev_sh, "Promoters")) if curr_sh else "",
            "Promoter Chg YoY": calc_delta(_held(curr_sh, "Promoters"), _held(yoy_sh, "Promoters")) if curr_sh else "",
            # added Dec 2026: return on assets, the lender measure the AASCANS score uses for banks / NBFCs
            "ROA %":    _c(roa_ser[0]),
            "ROA FY0":  _c(roa_ser[0]), "ROA FY-1": _c(roa_ser[1]), "ROA FY-2": _c(roa_ser[2]),
            "ROA FY-3": _c(roa_ser[3]), "ROA FY-4": _c(roa_ser[4]), "ROA FY-5": _c(roa_ser[5]),
            # added Dec 2026: borrowings at each year end (who is reducing debt) and, for lenders, deposits
            **{f"Debt FY{'' if k == 0 else '-'}{k}": _c(debt_ser[k]) for k in range(6)},
            **{f"Deposits FY{'' if k == 0 else '-'}{k}": _c(dep_ser[k]) for k in range(6)},
        }
        if curr_sh and row["Promoter %"] in ("", None):
            row["Promoter %"] = 0.0                  # no promoter row: professionally managed company
        ttm_profit = None
        if len(quarters) >= 4:
            _l4 = [first(qq, "Net Profit", "Profit after tax") for qq in quarters[-4:]]
            if all(isinstance(x, (int, float)) for x in _l4):
                ttm_profit = sum(_l4)
        return _fill_gaps(row, {
            "financial": is_financial, "ttm_profit": ttm_profit, "pe_shown": "stockpe" in ratios, "years": [p["Period"] for p in yearly_pnl],
            "bs": bs_by_year, "pnl": yearly_pnl, "quarters": quarters, "ranges": ranges_found,
            "pairs": {"Rev Growth QoQ %": (rev_curr, rev_prev), "Rev Growth YoY %": (rev_curr, rev_yoy),
                      "Profit Growth QoQ %": (prof_curr, prof_prev), "Profit Growth YoY %": (prof_curr, prof_yoy)},
        })

# ==========================================
# GOOGLE SHEETS & HEATMAP FORMATTER
# ==========================================
def setup_gsheet_and_heatmap():
    scope = ["https://spreadsheets.google.com/feeds", "https://www.googleapis.com/auth/drive"]
    creds = ServiceAccountCredentials.from_json_keyfile_name(CREDS_FILE, scope)
    client = gspread.authorize(creds)
    
    sheet = client.open_by_key(SPREADSHEET_ID)
    
    # Get or create sheet named 'screener'
    try:
        worksheet = sheet.worksheet(TAB_NAME)
    except gspread.exceptions.WorksheetNotFound:
        worksheet = sheet.add_worksheet(title=TAB_NAME, rows=2000, cols=30)
    
    # Conditional formatting rules
    green = {"red": 0.82, "green": 0.94, "blue": 0.83}  # Light Green
    
    rules = [
        {"col_indices": [4, 5], "threshold": 15.0},   # ROE % and ROCE % >= 15%
        {"col_indices": [8, 9], "threshold": 15.0},   # Rev Growth QoQ & YoY >= 15%
        {"col_indices": [11, 12], "threshold": 15.0}, # Profit Growth QoQ & YoY >= 15%
        {"col_indices": [13], "threshold": 8.0},      # OPM % >= 8%
        {"col_indices": [15, 17], "threshold": 1.0},  # FII & DII QoQ Chg >= 1%
        {"col_indices": [16, 18], "threshold": 5.0}   # FII & DII YoY Chg >= 5%
    ]

    requests_body = []
    for r in rules:
        for col in r["col_indices"]:
            rule_req = {
                "addConditionalFormatRule": {
                    "rule": {
                        "ranges": [{
                            "sheetId": worksheet.id,
                            "startRowIndex": 1,
                            "startColumnIndex": col,
                            "endColumnIndex": col + 1
                        }],
                        "booleanRule": {
                            "condition": {
                                "type": "NUMBER_GREATER_THAN_EQ",
                                "values": [{"userEnteredValue": str(r["threshold"])}]
                            },
                            "format": {
                                "backgroundColor": green
                            }
                        }
                    },
                    "index": 0
                }
            }
            requests_body.append(rule_req)

    # Remove the tab's existing colour rules first. Before, every 6-hour cycle added the same 10 rules again, so the
    # tab piled up hundreds of duplicate rules - a main reason the sheet became slow to open and scroll.
    try:
        meta = sheet.fetch_sheet_metadata({"fields": "sheets(properties(sheetId),conditionalFormats)"})
        n_old = next((len(s.get("conditionalFormats", [])) for s in meta.get("sheets", [])
                      if s["properties"]["sheetId"] == worksheet.id), 0)
        if n_old:
            sheet.batch_update({"requests": [{"deleteConditionalFormatRule": {"sheetId": worksheet.id, "index": 0}}
                                             for _ in range(n_old)]})
            print(f"🧹 Removed {n_old} old colour rules from '{TAB_NAME}'")
    except Exception as e:
        print(f"⚠️ Could not clear old colour rules: {e}")

    try:
        sheet.batch_update({"requests": requests_body})
        print(f"🎨 Heatmap formatting rules applied to '{TAB_NAME}' sheet!")
    except Exception as e:
        print(f"⚠️ Formatting notice: {e}")

    return worksheet

# ==========================================
# 24/7 BACKGROUND AUTOMATION ENGINE
# ==========================================
METRIC_TABS = {
    "ROCE Improving":   "ROCE Improving",
    "ROE Improving":    "ROE Improving",
    "OPM Improving":    "OPM Improving",
    "Sales Improving":  "Sales Improving",
    "Profit Improving": "Profit Improving",
    "FII Improving QoQ":"FII Up QoQ",
    "FII Improving YoY":"FII Up YoY",
    "ALL IMPROVING":    "ALL IMPROVING",
}


def write_metric_tabs(sheet, df):
    """Create/refresh one tab per improvement metric (the stocks where that
    flag is YES), plus the combined ALL IMPROVING tab. Each tab carries the
    full column set so you can see every number for the filtered stocks."""
    header = df.columns.values.tolist()
    for tab, col in METRIC_TABS.items():
        if col not in df.columns:
            print(f"   [TAB] {tab}: column '{col}' missing, skipped")
            continue
        sub = df[df[col] == "YES"]
        try:
            ws = sheet.worksheet(tab)
        except gspread.exceptions.WorksheetNotFound:
            ws = sheet.add_worksheet(title=tab, rows=2000, cols=max(40, len(header) + 2))
        ws.clear()
        ws.resize(rows=max(len(sub) + 50, 100), cols=len(header) + 2)
        ws.update([header] + (sub.values.tolist() if len(sub) else []))
        print(f"   [TAB] {tab}: {len(sub)} stocks")


def main_loop():
    fetcher = ScreenerFetcher()
    
    while True:
        print(f"\n==========================================")
        print(f"🚀 [CYCLE START] Syncing Screener data to Google Sheet tab '{TAB_NAME}'...")
        print(f"==========================================")
        
        # --shard K/N: fetch every N-th company (from K) and save them to india_shard_K.json, no sheet write (GitHub runs
        # three shards side by side: one runner does ~9 companies a minute, too slow for 3,250 inside 6 hours).
        # --merge: write the sheet from the saved shard files instead of fetching.
        arg = lambda name: next((a.split("=", 1)[1] if "=" in a else sys.argv[sys.argv.index(a) + 1]
                                 for a in sys.argv if a.startswith(name)), "")
        shard, merge = arg("--shard"), "--merge" in sys.argv
        if not merge:
            fetcher.login()
        worksheet = setup_gsheet_and_heatmap() if not shard else None

        universe = load_universe()
        if shard:
            k_, n_ = (int(x) for x in shard.split("/"))
            universe = universe[k_ - 1::n_]
            print(f"🧩 Shard {k_}/{n_}: {len(universe)} companies")
        # --only SYM,SYM,...: refetch just these companies; every other row is kept as it is in the sheet
        only = next((a.split("=", 1)[1] if "=" in a else sys.argv[sys.argv.index(a) + 1]
                     for a in sys.argv if a.startswith("--only")), "")
        only = [s.strip().upper() for s in only.split(",") if s.strip()]
        if only:
            universe = [s for s in universe if s.upper() in only] or only
        results, retry, not_found = [], [], []

        def one(sym, idx, total):
            try:
                data = fetcher.fetch_stock(sym)
                if data:
                    results.append(data)
                    print(f"[{idx}/{total}] ✅ {sym:<10} {data['Results Basis'][:4]} {data['Latest Quarter']:<8} | "
                          f"Rev QoQ: {str(data['Rev Growth QoQ %']):<6}% | FII QoQ: {str(data['FII Chg QoQ'])}")
                else:
                    not_found.append(sym)
                    print(f"[{idx}/{total}] ·  {sym}: no Screener page")
            except Throttled as e:
                retry.append(sym)
                print(f"[{idx}/{total}] ⏳ {sym}: throttled ({e}) - retried at the end")
            except Exception as e:
                retry.append(sym)
                print(f"[{idx}/{total}] ❌ {sym}: {e} - retried at the end")
            time.sleep(REQUEST_PAUSE_S)

        if merge:
            import glob
            for f in sorted(glob.glob("india_shard_*.json")):
                d = json.load(open(f, encoding="utf-8"))
                results += d["results"]; not_found += d["not_found"]; retry += d["retry"]
                print(f"   merged {f}: {len(d['results'])} companies")
            universe = list(dict.fromkeys(universe + [r["Symbol"] for r in results]))
        for idx, sym in enumerate([] if merge else universe, start=1):
            one(sym, idx, len(universe))
        if retry and not merge:                                    # second pass, slower, after a pause
            print(f"\n🔁 Retrying {len(retry)} companies that failed the first time...")
            time.sleep(120)
            first_pass, retry = retry, []
            for idx, sym in enumerate(first_pass, start=1):
                one(sym, idx, len(first_pass))
                time.sleep(REQUEST_PAUSE_S)
        print(f"\n📊 Coverage: {len(results)} of {len(universe)} companies fetched; "
              f"{len(not_found)} have no Screener page; {len(retry)} still failing: {retry[:20]}")

        if shard:
            json.dump({"results": results, "not_found": not_found, "retry": retry},
                      open(f"india_shard_{shard.split('/')[0]}.json", "w", encoding="utf-8"), default=str)
            print(f"\n💾 Shard saved: {len(results)} companies")
            return
        if not only and len(results) < 0.8 * (len(universe) - len(not_found)):
            print(f"\n!! Only {len(results)} of {len(universe)} companies fetched - the sheet was NOT written "
                  f"(Screener.in throttling or blocking?). Run again later.")
            if "--once" in sys.argv:
                sys.exit(1)
            results = []
        if results and only:
            old = worksheet.get_all_records()
            fresh = {r["Symbol"]: r for r in results}
            merged = [fresh.pop(r.get("Symbol"), r) for r in old] + list(fresh.values())
            print(f"   --only: {len(results)} companies replaced in {len(old)} existing rows")
            results = merged
        if results:
            df = pd.DataFrame(results)
            df = df.fillna("")
            
            # Overwrite the sheet with the fresh full dataset
            worksheet.clear()
            worksheet.resize(rows=len(df) + 50, cols=len(df.columns) + 2)   # 3,000+ companies: grow the tab
            worksheet.update([df.columns.values.tolist()] + df.values.tolist())

            # --- split into per-metric sub-tabs + combined ALL IMPROVING ---
            try:
                _scope = ["https://spreadsheets.google.com/feeds",
                          "https://www.googleapis.com/auth/drive"]
                _creds = ServiceAccountCredentials.from_json_keyfile_name(CREDS_FILE, _scope)
                _sheet = gspread.authorize(_creds).open_by_key(SPREADSHEET_ID)
                write_metric_tabs(_sheet, df)
            except Exception as _e:
                print(f"   [TAB] metric-tab write failed: {_e}")
            print(f"\n🎉 Successfully updated '{TAB_NAME}' tab ({len(results)} stocks pushed)!")

        if "--once" in sys.argv:
            print("\nDone (--once).")
            return
        print(f"\n💤 Cycle completed. Waiting for {LOOP_INTERVAL_HRS} hours until the next update...")
        time.sleep(LOOP_INTERVAL_HRS * 3600)

if __name__ == "__main__":
    main_loop()