using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEngine;
using UnityEngine.TextCore.Text;
using UnityEngine.UIElements;

namespace HasuCampus
{
    /// <summary>
    /// What's drawn over the campus (src/campus/CampusGame.tsx and its parts), in UI Toolkit on the game's story canvas
    /// (1920 × 1080 scaled by the screen, Expand: src/characters/storyLine.ts):
    /// - Talk: near a member, "Talk to her" (E, or the button); then the story's message window (StoryUIWindow: no box,
    ///   [name] over the line, white Klee One with a thin black outline, the reader's English under it), Space, Enter or
    ///   a click for her next line, after the last "Read this scene" and "Bye"; Esc closes it (Dialogue.tsx).
    /// - The minimap (Minimap.tsx): the campus round her from above, her arrow, the members as the story's face icons in
    ///   their colours; a click (or M) opens the whole map.
    /// - The character menu (C): who you walk as, The Buds' eight.
    /// </summary>
    public class CampusHud : MonoBehaviour
    {
        public CampusBootstrap boot;
        public PanelSettings Panel { get; private set; }
        public UIDocument Document { get; private set; }

        /// <summary>The minimap's size (reference px; the browser's 132 CSS px) and the campus it shows across (m).</summary>
        const float MapSize = 200, Span = 90;
        /// <summary>The message window's text (storyLine.ts MESSAGE and NAME), and its outline: 0.05 em outside the glyph.</summary>
        const float MessageSize = 52, NameSize = 40, EnglishSize = 28, OutlineEm = 0.05f;
        /// <summary>The site's colours (docs/ui.md): the game's filled-control gradient, the minimap's arrow.</summary>
        static readonly Color GradFrom = Hex("#65defc"), GradTo = Hex("#938aff"), Arrow = Hex("#ea6a9e");
        internal static readonly Color Ink = Hex("#10131b");
        /// <summary>Each member's colour (src/live/memberColors.ts MEMBER_COLORS).</summary>
        static readonly Dictionary<int, Color> MemberColors = new Dictionary<int, Color>
        {
            [1021] = Hex("#68be8d"), [1022] = Hex("#ba2636"), [1023] = Hex("#e5a1c3"),
            [1031] = Hex("#f8b500"), [1032] = Hex("#5383c3"), [1033] = Hex("#e7609e"),
            [1041] = Hex("#a2d7dd"), [1042] = Hex("#fad764"), [1043] = Hex("#9d8de2"),
            [1051] = Hex("#1ebecd"), [1052] = Hex("#f08a5d"),
        };

        VisualElement root, prompt, window, buttons, menu, menuGrid, mapLayer, mapBox, mapImage, arrow, loading, crowdButton, clockChip, ambientLayer;
        VisualElement who, concert, progress;
        Label elapsed;
        int lastSecond = -1;
        Label promptLabel, nameLabel, jaLabel, enLabel, footLabel, loadingLabel, crowdLabel, clockLabel, ambientJaLabel, ambientEnLabel;
        /// <summary>The prompt button's words now (CampusBootstrap.Prompt), or null while it's hidden.</summary>
        public string PromptText { get; private set; }
        /// <summary>The crowd toggle button's words now, or null while it's hidden.</summary>
        public string CrowdButtonText => crowdButton != null && crowdButton.style.display == DisplayStyle.Flex ? crowdLabel?.text : null;
        bool? crowdButtonOn;
        /// <summary>The clock chip's text now, or null while hidden.</summary>
        public string ClockText { get; private set; }
        /// <summary>The ambient overheard line text now, or null while hidden.</summary>
        public string AmbientText { get; private set; }
        readonly Dictionary<int, VisualElement> pins = new Dictionary<int, VisualElement>();
        readonly Label[] doorNames = new Label[2];
        Label schoolPin;
        int schoolPinFor = -1;
        readonly int[] nearestDoor = new int[2];
        readonly float[] nearestDoorDistance = new float[2];
        readonly Vector3[] nearestDoorAt = new Vector3[2];
        readonly Vector2[] doorNameAt = new Vector2[2];
        Camera walkCamera;
        readonly Dictionary<int, Texture2D> icons = new Dictionary<int, Texture2D>();
        FontDefinition? story;
        FontDefinition ui;
        Texture2D gradient, shade;
        /// <summary>For the parts drawn on the same panel (CampusMenu's lists): its root, the buttons' gradient, the story's font.</summary>
        internal VisualElement Root => root;
        internal Texture2D ButtonGradient => gradient;
        internal FontDefinition? StoryFontDef => story;
        CampusMap map;
        bool fullMap;

        // the talk on screen
        CampusTalks.Member her;
        CampusTalks.Talk talk;
        int lineIndex;

        public bool Talking => talk != null;
        public bool MenuOpen => menu != null && menu.style.display == DisplayStyle.Flex;
        public bool MapOpen => fullMap;
        public bool AmbientVisible => ambientLayer != null && ambientLayer.style.display == DisplayStyle.Flex;
        /// <summary>Where the screen, the message window, the map and the menu's grid are laid out (panel units: for checks).</summary>
        public Rect ScreenBounds => root.worldBound;
        public Rect WindowBounds => window.worldBound;
        public Rect MapBounds => mapBox.worldBound;
        public Rect MenuBounds => menuGrid.worldBound;
        public Rect ClockBounds => clockChip.worldBound;
        public int LineIndex => lineIndex;
        /// <summary>Whether the pointer is over something of ours (the camera's drag leaves it alone).</summary>
        public bool PointerOnUi()
        {
            var panel = root?.panel;
            if (panel == null) return false;
            var p = RuntimePanelUtils.ScreenToPanel(panel, new Vector2(Input.mousePosition.x, Screen.height - Input.mousePosition.y));
            return panel.Pick(p) != null;
        }

        void Awake()
        {
            // (no theme: every element here is styled in code, so Unity's "No Theme Style Sheet" warning doesn't matter; an
            // empty ThemeStyleSheet made in code breaks its style matching)
            Panel = ScriptableObject.CreateInstance<PanelSettings>();
            Panel.scaleMode = PanelScaleMode.ScaleWithScreenSize;
            Panel.referenceResolution = new Vector2Int(1920, 1080);
            Panel.screenMatchMode = PanelScreenMatchMode.Expand;
            Panel.clearColor = true;
            Panel.colorClearValue = Color.clear;
            var go = new GameObject("HUD");
            go.transform.SetParent(transform, false);
            go.SetActive(false);
            Document = go.AddComponent<UIDocument>();
            Document.panelSettings = Panel;
            go.SetActive(true);
            Build();
        }

        void Build()
        {
            // (without the story's font its texts take the UI font from the root)
            var storyFont = StoryFont.Load();
            story = storyFont != null ? FontDefinition.FromSDFFont(storyFont) : (FontDefinition?)null;
            var uiFont = FontAsset.CreateFontAsset("Helvetica Neue", "Medium", 90) ?? storyFont;
            if (uiFont != null) ui = FontDefinition.FromSDFFont(uiFont);
            gradient = Gradient(GradFrom, GradTo, horizontal: true);
            shade = Gradient(new Color(0, 0, 0, 0.55f), new Color(0, 0, 0, 0), horizontal: false);
            foreach (var m in new[] { 1031, 1032, 1033, 1041, 1042, 1043, 1051, 1052 }) icons[m] = Icon(m);

            root = Document.rootVisualElement;
            root.pickingMode = PickingMode.Ignore;
            // over the whole screen (Unity's theme would say so; without one the root is as tall as its content, 0 here,
            // and what's anchored to the foot or stretched top to bottom lands above the screen)
            root.style.position = Position.Absolute;
            root.style.left = root.style.top = root.style.right = root.style.bottom = 0;
            if (ui.fontAsset != null) root.style.unityFontDefinition = ui;
            root.style.color = Color.white;
            for (int i = 0; i < doorNames.Length; i++) doorNames[i] = DoorName(root);

            // the prompt, bottom right (CampusGame.tsx's talk button): what E does here, as CampusBootstrap.Here decides it
            // (talking to her near you, the stage's curtain, into her room, back to the campus, the wardrobe)
            prompt = Pill(gradient, Color.white);
            prompt.style.position = Position.Absolute;
            prompt.style.right = 48;
            prompt.style.bottom = 56;
            promptLabel = Text("", 30, prompt);
            prompt.RegisterCallback<ClickEvent>(e => { e.StopPropagation(); boot.Interact(); });
            prompt.style.display = DisplayStyle.None;
            root.Add(prompt);

            // the message window, across the foot (Dialogue.tsx)
            window = new VisualElement();
            window.style.position = Position.Absolute;
            window.style.left = window.style.right = window.style.bottom = 0;
            window.style.paddingTop = 80;
            window.style.paddingBottom = 34;
            window.style.paddingLeft = window.style.paddingRight = 48;
            window.style.alignItems = Align.Center;
            window.style.backgroundImage = new StyleBackground(shade);
            nameLabel = Text("", NameSize, window, story);
            Outline(nameLabel, NameSize);
            jaLabel = Text("", MessageSize, window, story);
            Outline(jaLabel, MessageSize);
            jaLabel.style.maxWidth = 1500;
            jaLabel.style.marginTop = 4;
            enLabel = Text("", EnglishSize, window);
            Outline(enLabel, EnglishSize);
            enLabel.style.maxWidth = 1500;
            enLabel.style.marginTop = 6;
            enLabel.style.color = new Color(1, 1, 1, 0.85f);
            var foot = new VisualElement();
            foot.style.flexDirection = FlexDirection.Row;
            foot.style.alignItems = Align.Center;
            foot.style.marginTop = 18;
            foot.style.minHeight = 66;
            footLabel = Text("", 24, foot);
            footLabel.style.color = new Color(1, 1, 1, 0.6f);
            buttons = new VisualElement();
            buttons.style.flexDirection = FlexDirection.Row;
            var read = Pill(gradient, Color.white);
            Text("Read this scene", 26, read);
            read.RegisterCallback<ClickEvent>(e => { e.StopPropagation(); ReadScene(); });
            var bye = Pill(null, Ink);
            bye.style.backgroundColor = Color.white;
            bye.style.marginLeft = 18;
            Text("Bye", 26, bye);
            bye.RegisterCallback<ClickEvent>(e => { e.StopPropagation(); boot.EndTalk(); });
            buttons.Add(read);
            buttons.Add(bye);
            foot.Add(buttons);
            window.Add(foot);
            window.RegisterCallback<ClickEvent>(e => Next());
            window.style.display = DisplayStyle.None;
            root.Add(window);

            // the minimap, top left (Minimap.tsx)
            mapLayer = new VisualElement();
            mapLayer.style.position = Position.Absolute;
            mapLayer.style.left = mapLayer.style.top = 24;
            mapLayer.pickingMode = PickingMode.Ignore;
            mapBox = new VisualElement();
            mapBox.style.flexShrink = 0;
            mapBox.style.overflow = Overflow.Hidden;
            mapBox.style.backgroundColor = Hex("#0d1424");
            Radius(mapBox, 30);
            Border(mapBox, 3, new Color(1, 1, 1, 0.8f));
            mapImage = new VisualElement { pickingMode = PickingMode.Ignore };
            mapImage.style.position = Position.Absolute;
            mapBox.Add(mapImage);
            schoolPin = DoorName(mapBox);
            arrow = new VisualElement { pickingMode = PickingMode.Ignore };
            arrow.style.position = Position.Absolute;
            arrow.style.width = arrow.style.height = 34;
            arrow.generateVisualContent += DrawArrow;
            mapBox.Add(arrow);
            mapBox.RegisterCallback<ClickEvent>(e => { e.StopPropagation(); ToggleMap(); });
            mapLayer.RegisterCallback<ClickEvent>(e => { if (fullMap) ToggleMap(); });
            mapLayer.Add(mapBox);
            mapLayer.style.display = DisplayStyle.None;
            root.Add(mapLayer);

            // the school-day clock chip, top left below the minimap (M6): click or K opens Time of day
            clockChip = new VisualElement();
            clockChip.style.position = Position.Absolute;
            clockChip.style.left = 24;
            clockChip.style.top = 236;
            clockChip.style.flexDirection = FlexDirection.Row;
            clockChip.style.alignItems = Align.Center;
            clockChip.style.justifyContent = Justify.Center;
            clockChip.style.minHeight = 46;
            clockChip.style.paddingLeft = clockChip.style.paddingRight = 22;
            clockChip.style.backgroundColor = new Color(0.05f, 0.08f, 0.14f, 0.78f);
            Radius(clockChip, 23);
            Border(clockChip, 2, new Color(1, 1, 1, 0.55f));
            clockLabel = Text("", 22, clockChip);
            clockChip.RegisterCallback<ClickEvent>(e => { e.StopPropagation(); boot.ShowClock(); });
            clockChip.style.display = DisplayStyle.None;
            root.Add(clockChip);

            // subtle overheard subtitle chip for nearby NPC-to-NPC exchanges (bottom center, non-blocking)
            ambientLayer = new VisualElement { pickingMode = PickingMode.Ignore };
            ambientLayer.style.position = Position.Absolute;
            ambientLayer.style.left = ambientLayer.style.right = 0;
            ambientLayer.style.bottom = 40;
            ambientLayer.style.alignItems = Align.Center;
            var ambientBox = new VisualElement { pickingMode = PickingMode.Ignore };
            ambientBox.style.backgroundColor = new Color(0.05f, 0.08f, 0.14f, 0.72f);
            ambientBox.style.paddingLeft = ambientBox.style.paddingRight = 28;
            ambientBox.style.paddingTop = ambientBox.style.paddingBottom = 12;
            ambientBox.style.maxWidth = 1100;
            ambientBox.style.alignItems = Align.Center;
            Radius(ambientBox, 20);
            Border(ambientBox, 1.5f, new Color(1, 1, 1, 0.25f));
            ambientJaLabel = Text("", 26, ambientBox, story);
            ambientEnLabel = Text("", 20, ambientBox);
            ambientEnLabel.style.marginTop = 4;
            ambientEnLabel.style.color = new Color(1, 1, 1, 0.8f);
            ambientLayer.Add(ambientBox);
            ambientLayer.style.display = DisplayStyle.None;
            root.Add(ambientLayer);

            // who you walk as: the button top right (where the browser has Home) and the menu; beside it the opt-in
            // crowd toggle (campus only, when the crowd's data is there)
            var topRight = new VisualElement { pickingMode = PickingMode.Ignore };
            topRight.style.position = Position.Absolute;
            topRight.style.right = 24;
            topRight.style.top = 24;
            topRight.style.flexDirection = FlexDirection.Row;
            topRight.style.alignItems = Align.Center;
            crowdButton = Pill(null, Ink);
            crowdButton.style.backgroundColor = Color.white;
            crowdButton.style.marginRight = 14;
            crowdLabel = Text("Crowd: Off (B)", 26, crowdButton);
            crowdButton.RegisterCallback<ClickEvent>(e => { e.StopPropagation(); boot.Crowd?.ToggleUserEnabled(); });
            crowdButton.style.display = DisplayStyle.None;
            topRight.Add(crowdButton);
            who = Pill(null, Ink);
            who.style.backgroundColor = Color.white;
            Text("Characters", 26, who);
            who.RegisterCallback<ClickEvent>(e => { e.StopPropagation(); ToggleMenu(); });
            topRight.Add(who);
            root.Add(topRight);
            menu = new VisualElement();
            menu.style.position = Position.Absolute;
            menu.style.left = menu.style.right = menu.style.top = menu.style.bottom = 0;
            menu.style.backgroundColor = new Color(0, 0, 0, 0.6f);
            menu.style.alignItems = Align.Center;
            menu.style.justifyContent = Justify.Center;
            menu.RegisterCallback<ClickEvent>(e => ToggleMenu());
            var title = Text("Walk as", 40, menu);
            title.style.marginBottom = 24;
            menuGrid = new VisualElement();
            menuGrid.style.flexDirection = FlexDirection.Row;
            menuGrid.style.flexWrap = Wrap.Wrap;
            menuGrid.style.justifyContent = Justify.Center;
            menuGrid.style.width = 4 * 236;
            menu.Add(menuGrid);
            menu.style.display = DisplayStyle.None;
            root.Add(menu);

            concert = new VisualElement { pickingMode = PickingMode.Ignore };
            concert.style.position = Position.Absolute;
            concert.style.left = concert.style.right = concert.style.top = 24;
            concert.style.flexDirection = FlexDirection.Row;
            concert.style.justifyContent = Justify.SpaceBetween;
            concert.style.alignItems = Align.FlexStart;
            var song = new VisualElement();
            song.style.backgroundColor = new Color(0.025f, 0.035f, 0.09f, 0.74f);
            song.style.paddingLeft = song.style.paddingRight = 24;
            song.style.paddingTop = song.style.paddingBottom = 14;
            song.style.alignItems = Align.FlexStart;
            Radius(song, 22);
            Text("Hikari no Naka de Hana Saite", 28, song);
            elapsed = Text("", 22, song);
            elapsed.style.color = new Color(0.85f, 0.9f, 1);
            progress = new VisualElement();
            progress.style.backgroundImage = new StyleBackground(gradient);
            progress.style.height = 4;
            progress.style.marginTop = 8;
            song.Add(progress);
            concert.Add(song);
            var leave = Pill(null, Color.white);
            leave.style.backgroundColor = song.style.backgroundColor;
            Text("Leave  (Esc)", 26, leave);
            leave.RegisterCallback<ClickEvent>(e => { e.StopPropagation(); boot.Performance?.Leave(); });
            concert.Add(leave);
            concert.style.display = DisplayStyle.None;
            root.Add(concert);

            loading = new VisualElement { pickingMode = PickingMode.Ignore };
            loading.style.position = Position.Absolute;
            loading.style.left = loading.style.right = loading.style.top = loading.style.bottom = 0;
            loading.style.alignItems = Align.Center;
            loading.style.justifyContent = Justify.Center;
            var chip = new VisualElement { pickingMode = PickingMode.Ignore };
            chip.style.backgroundColor = new Color(0, 0, 0, 0.5f);
            Radius(chip, 40);
            chip.style.paddingLeft = chip.style.paddingRight = 36;
            chip.style.paddingTop = chip.style.paddingBottom = 16;
            loadingLabel = Text("Loading…", 28, chip);
            loading.Add(chip);
            root.Add(loading);
        }

        void Update()
        {
            if (boot == null) return;
            bool playing = boot.Performing;
            concert.style.display = playing ? DisplayStyle.Flex : DisplayStyle.None;
            who.style.display = playing ? DisplayStyle.None : DisplayStyle.Flex;
            if (playing)
            {
                UpdateCrowdButton(false);
                loading.style.display = mapLayer.style.display = DisplayStyle.None;
                ShowPrompt(null);
                ShowClockChip(null);
                ShowAmbient(null);
                var show = boot.Performance;
                int second = show.Duration > 0 ? (int)show.Seconds : -1;
                if (second != lastSecond || second < 0)
                {
                    lastSecond = second;
                    elapsed.text = second < 0 ? "Getting ready…" :
                        $"{second / 60}:{second % 60:00}  /  {(int)show.Duration / 60}:{(int)show.Duration % 60:00}";
                    progress.style.width = Length.Percent(second < 0 ? 0 : 100f * second / show.Duration);
                }
                return;
            }
            bool failed = boot.state == CampusBootstrap.State.Failed;
            var error = boot.Performance != null ? boot.Performance.Error : null;
            loading.style.display = boot.Busy || failed || error != null ? DisplayStyle.Flex : DisplayStyle.None;
            loadingLabel.text = failed ? "Couldn't load the campus." : error ?? "Loading…";
            if (boot.state != CampusBootstrap.State.Ready) { ShowPrompt(null); UpdateCrowdButton(false); ShowClockChip(null); ShowAmbient(null); return; }
            if (map == null && boot.Map != null) SetMap(boot.Map);
            // (the places and the wardrobe, CampusMenu, take the keys while open)
            if (boot.Menu != null && boot.Menu.Open) { ShowPrompt(null); UpdateCrowdButton(false); ShowClockChip(null); ShowAmbient(null); UpdateMap(); return; }
            if (Input.GetKeyDown(KeyCode.C)) ToggleMenu();
            else if (Input.GetKeyDown(KeyCode.Escape))
            {
                if (MenuOpen) ToggleMenu();
                else if (fullMap) ToggleMap();
                else if (Talking) boot.EndTalk();
            }
            else if (Talking && (Input.GetKeyDown(KeyCode.Space) || Input.GetKeyDown(KeyCode.Return) || Input.GetKeyDown(KeyCode.KeypadEnter))) Next();
            else if (!MenuOpen && OnCampus && Input.GetKeyDown(KeyCode.M)) ToggleMap();

            bool overlay = Talking || MenuOpen || fullMap;
            ShowPrompt(overlay ? null : boot.Prompt);
            // (hidden while talking or with a menu or the whole map open, when B doesn't toggle it either)
            UpdateCrowdButton(!overlay && OnCampus && boot.Crowd != null && boot.Crowd.Available);
            ShowClockChip(!overlay && OnCampus && boot.enableLivingCampus && boot.Schedule != null ? boot.Schedule.ChipText : null);
            ShowAmbient(!overlay && OnCampus && boot.enableLivingCampus ? boot.Living?.ActiveAmbient : null);
            UpdateMap();
        }

        /// <summary>The top-right crowd toggle pill: shown on the campus when crowd data is available, accented when on.</summary>
        void UpdateCrowdButton(bool show)
        {
            if (crowdButton == null) return;
            crowdButton.style.display = show ? DisplayStyle.Flex : DisplayStyle.None;
            if (!show) return;
            bool on = boot.Crowd.UserEnabled;
            if (crowdButtonOn == on) return;
            crowdButtonOn = on;
            crowdLabel.text = on ? "Crowd: On (B)" : "Crowd: Off (B)";
            crowdButton.style.backgroundImage = on ? new StyleBackground(gradient) : new StyleBackground(StyleKeyword.None);
            crowdButton.style.backgroundColor = on ? Color.clear : Color.white;
            crowdButton.style.color = on ? Color.white : Ink;
        }

        Label DoorName(VisualElement parent)
        {
            var label = Text("", 23, parent);
            label.style.position = Position.Absolute;
            label.style.backgroundColor = new Color(0.06f, 0.06f, 0.1f, 0.80f);
            label.style.whiteSpace = WhiteSpace.NoWrap;
            label.style.paddingLeft = label.style.paddingRight = 16;
            label.style.paddingTop = label.style.paddingBottom = 7;
            label.style.translate = new Translate(Length.Percent(-50), Length.Percent(-100));
            Radius(label, 18);
            label.style.display = DisplayStyle.None;
            return label;
        }

        // Project at most one name per side, so looking down a corridor doesn't stack
        // eleven labels on top of one another. These are hints. E and the button use Here.
        void LateUpdate()
        {
            if (!boot) return;
            var doors = !boot.Busy && boot.Player != null && !Talking && !MenuOpen &&
                !fullMap && boot.Menu != null && !boot.Menu.Open ? boot.Doors : null;
            if (!walkCamera && doors != null) walkCamera = Camera.main;
            var exits = boot.StairSigns;
            int count = doors == null || !walkCamera ? 0 : doors.Count + (exits?.Count ?? 0);
            // One pass over the doors and stair signs: the nearest in view on each half of the screen.
            float range = OnCampus ? 100 : 64;
            for (int side = 0; side < 2; side++) { nearestDoor[side] = -1; nearestDoorDistance[side] = range; }
            for (int i = 0; i < count; i++)
            {
                var at = i < doors.Count ? doors[i].at : exits[i - doors.Count];
                float distance = (at - boot.Player.transform.position).sqrMagnitude;
                if (distance >= Mathf.Max(nearestDoorDistance[0], nearestDoorDistance[1])) continue;
                var p = walkCamera.WorldToViewportPoint(at + Vector3.up * 2.03f);
                if (p.z <= 0 || p.y < 0.16f || p.y > 0.91f || p.x < 0.08f || p.x > 0.92f) continue;
                int side = p.x < 0.5f ? 0 : 1;
                if (distance >= nearestDoorDistance[side]) continue;
                nearestDoor[side] = i;
                nearestDoorDistance[side] = distance;
                nearestDoorAt[side] = p;
            }
            // Each label's style is written only when it changes, so a still view doesn't lay the HUD out again.
            for (int side = 0; side < 2; side++)
            {
                var label = doorNames[side];
                int nearest = nearestDoor[side];
                var display = nearest >= 0 ? DisplayStyle.Flex : DisplayStyle.None;
                if (label.style.display != display) label.style.display = display;
                if (nearest < 0) continue;
                var room = nearest < doors.Count ? CampusRooms.Of(doors[nearest].destination) : null;
                var text = room is CampusRooms.StoryRoom storyRoom ? storyRoom.card : room?.en ?? "Exit to campus";
                if (label.text != text) label.text = text;
                var at = new Vector2(nearestDoorAt[side].x, 1 - nearestDoorAt[side].y) * 100;
                if ((at - doorNameAt[side]).sqrMagnitude < 0.0025f) continue; // (under 0.05% of the screen)
                doorNameAt[side] = at;
                label.style.left = Length.Percent(at.x);
                label.style.top = Length.Percent(at.y);
            }
        }

        /// <summary>The prompt button with these words (E's), or hidden for null; its text set only when they change.</summary>
        void ShowPrompt(string label)
        {
            if (label == PromptText) return;
            PromptText = label;
            prompt.style.display = label != null ? DisplayStyle.Flex : DisplayStyle.None;
            if (label != null) promptLabel.text = label + "  (E)";
        }

        void ShowClockChip(string label)
        {
            if (label == ClockText) return;
            ClockText = label;
            clockChip.style.display = label != null ? DisplayStyle.Flex : DisplayStyle.None;
            if (label != null) clockLabel.text = label + "  (K)";
        }

        void ShowAmbient(CampusLiving.AmbientBubble? bubble)
        {
            string next = bubble is CampusLiving.AmbientBubble b ? $"[{b.speakerJa}] {b.lineJa}" : null;
            if (next == AmbientText) return;
            AmbientText = next;
            if (bubble is CampusLiving.AmbientBubble active)
            {
                ambientJaLabel.text = next;
                ambientEnLabel.text = active.lineEn ?? "";
                ambientEnLabel.style.display = string.IsNullOrEmpty(active.lineEn) ? DisplayStyle.None : DisplayStyle.Flex;
                ambientLayer.style.display = DisplayStyle.Flex;
            }
            else
            {
                ambientLayer.style.display = DisplayStyle.None;
            }
        }

        // ------------------------------------------------------------------ talk

        /// <summary>Show a talk from its first line.</summary>
        public void ShowTalk(CampusTalks.Member member, CampusTalks.Talk t)
        {
            her = member;
            talk = t;
            lineIndex = 0;
            window.style.display = DisplayStyle.Flex;
            ShowLine();
        }

        public void HideTalk()
        {
            talk = null;
            her = null;
            window.style.display = DisplayStyle.None;
        }

        /// <summary>Her next line (nothing after the last: that's for Read this scene or Bye).</summary>
        public void Next()
        {
            if (talk == null || lineIndex >= talk.lines.Count - 1) return;
            lineIndex++;
            ShowLine();
        }

        void ShowLine()
        {
            var line = talk.lines[lineIndex];
            nameLabel.text = $"[{boot.Talks.NameOn(her, line)}]";
            jaLabel.text = line.ja;
            enLabel.text = line.en ?? "";
            enLabel.style.display = string.IsNullOrEmpty(line.en) ? DisplayStyle.None : DisplayStyle.Flex;
            bool last = lineIndex == talk.lines.Count - 1;
            buttons.style.display = last ? DisplayStyle.Flex : DisplayStyle.None;
            footLabel.style.display = last ? DisplayStyle.None : DisplayStyle.Flex;
            footLabel.text = $"{lineIndex + 1} / {talk.lines.Count} · click";
        }

        /// <summary>The reader at the talk's first line, in the browser.</summary>
        public string ReaderLink => talk == null ? null : CampusTalks.ReaderLink(her, talk);

        void ReadScene()
        {
            if (talk != null) Application.OpenURL(ReaderLink);
        }

        // ------------------------------------------------------------------ minimap

        void SetMap(CampusMap m)
        {
            map = m;
            mapImage.style.backgroundImage = new StyleBackground(m.texture);
            mapLayer.style.display = DisplayStyle.Flex;
        }

        public void ToggleMap()
        {
            if (boot.Performing) return;
            fullMap = !fullMap;
            // the whole map: over a dark screen, 86% of its shorter side (Minimap.tsx); a click anywhere closes it
            var s = mapLayer.style;
            s.left = s.top = fullMap ? 0 : 24;
            s.right = s.bottom = fullMap ? new StyleLength(0f) : new StyleLength(StyleKeyword.Auto);
            s.alignItems = fullMap ? Align.Center : Align.FlexStart;
            s.justifyContent = fullMap ? Justify.Center : Justify.FlexStart;
            s.backgroundColor = fullMap ? new Color(0, 0, 0, 0.6f) : Color.clear;
            mapLayer.pickingMode = fullMap ? PickingMode.Position : PickingMode.Ignore;
        }

        /// <summary>Whether she's on the campus (the map is the campus's: in a room there's none).</summary>
        bool OnCampus => boot.Place == CampusBootstrap.Campus;

        void UpdateMap()
        {
            var me = boot.Player;
            if (map == null || me == null) return;
            mapLayer.style.display = OnCampus ? DisplayStyle.Flex : DisplayStyle.None;
            if (!OnCampus) return;
            var panel = root.layout;
            float size = fullMap ? Mathf.Min(panel.width, panel.height) * 0.86f : MapSize;
            if (float.IsNaN(size) || size <= 0) size = MapSize;
            mapBox.style.width = mapBox.style.height = size;
            // px per map unit; the map's (0-1 across, 0-1 down) top left in the box
            var m = map.ToMap(me.transform.position);
            float mx = m.x, my = 1 - m.y;
            float scale = fullMap ? size : size / (Span / CampusMap.Square.size);
            float ox = fullMap ? 0 : size / 2 - mx * scale, oy = fullMap ? 0 : size / 2 - my * scale;
            mapImage.style.left = ox;
            mapImage.style.top = oy;
            mapImage.style.width = mapImage.style.height = scale;
            schoolPin.style.display = fullMap && boot.Doors.Count > 0 ? DisplayStyle.Flex : DisplayStyle.None;
            if (fullMap && boot.Doors.Count > 0)
            {
                // The entrances stand side by side, so one pin names them all (each hall's Places card).
                var entry = map.ToMap(boot.Doors[0].at);
                if (schoolPinFor != boot.Doors.Count)
                {
                    schoolPinFor = boot.Doors.Count;
                    schoolPin.text = string.Join(" · ", boot.Doors.Select(d => CampusRooms.Of(d.destination) is CampusRooms.StoryRoom r ? r.card : d.destination));
                }
                schoolPin.style.left = entry.x * size;
                schoolPin.style.top = (1 - entry.y) * size;
            }
            var seen = new HashSet<int>();
            foreach (var s in boot.Slots)
            {
                seen.Add(s.data.cid);
                if (!pins.TryGetValue(s.data.cid, out var pin))
                {
                    pin = Face(s.data.cid, 36, 3);
                    pin.pickingMode = PickingMode.Ignore;
                    pin.style.position = Position.Absolute;
                    pins[s.data.cid] = pin;
                    mapBox.Add(pin);
                }
                var u = map.ToMap(s.spot);
                float x = ox + u.x * scale, y = oy + (1 - u.y) * scale;
                bool shown = x > -18 && y > -18 && x < size + 18 && y < size + 18;
                pin.style.display = shown ? DisplayStyle.Flex : DisplayStyle.None;
                pin.style.left = x - 18;
                pin.style.top = y - 18;
            }
            foreach (var kv in pins) if (!seen.Contains(kv.Key)) kv.Value.style.display = DisplayStyle.None;
            // her arrow over the pins: drawn pointing down (the gate, +z), turned by her facing (+x is to the map's left)
            arrow.BringToFront();
            arrow.style.left = ox + mx * scale - 17;
            arrow.style.top = oy + my * scale - 17;
            arrow.style.rotate = new Rotate(new Angle(me.transform.eulerAngles.y, AngleUnit.Degree));
        }

        // ------------------------------------------------------------------ the character menu

        public void ToggleMenu()
        {
            bool open = !MenuOpen;
            if (open && (Talking || boot.Busy || (boot.Menu != null && boot.Menu.Open))) return;
            menu.style.display = open ? DisplayStyle.Flex : DisplayStyle.None;
            if (!open) return;
            menuGrid.Clear();
            foreach (var m in boot.Talks.members)
            {
                bool me = m.cid == boot.PlayerCid;
                var tile = new VisualElement();
                tile.style.width = 212;
                tile.style.marginLeft = tile.style.marginRight = 12;
                tile.style.marginBottom = 24;
                tile.style.paddingTop = tile.style.paddingBottom = 16;
                tile.style.alignItems = Align.Center;
                Radius(tile, 24);
                tile.style.backgroundColor = me ? new Color(1, 1, 1, 0.22f) : new Color(1, 1, 1, 0.08f);
                if (me) Border(tile, 3, MemberColors.TryGetValue(m.cid, out var c) ? c : Color.white);
                tile.Add(Face(m.cid, 128, 5));
                var en = Text(m.name, 28, tile);
                en.style.marginTop = 10;
                var ja = Text(m.ja, 26, tile, story);
                ja.style.color = new Color(1, 1, 1, 0.75f);
                int cid = m.cid;
                tile.RegisterCallback<ClickEvent>(e =>
                {
                    e.StopPropagation();
                    ToggleMenu();
                    if (cid != boot.PlayerCid) boot.WalkAs(cid);
                });
                menuGrid.Add(tile);
            }
        }

        // ------------------------------------------------------------------ parts

        internal Label Text(string s, float size, VisualElement parent, FontDefinition? font = null)
        {
            var l = new Label(s) { pickingMode = PickingMode.Ignore };
            l.style.fontSize = size;
            l.style.unityTextAlign = TextAnchor.MiddleCenter;
            l.style.whiteSpace = WhiteSpace.Normal;
            l.style.marginLeft = l.style.marginRight = l.style.marginTop = l.style.marginBottom = 0;
            l.style.paddingLeft = l.style.paddingRight = l.style.paddingTop = l.style.paddingBottom = 0;
            if (font is FontDefinition f) l.style.unityFontDefinition = f;
            parent.Add(l);
            return l;
        }

        /// <summary>The game's thin black outline (storyLine.ts OUTLINE_EM).</summary>
        static void Outline(Label l, float size)
        {
            l.style.unityTextOutlineWidth = OutlineEm * size;
            l.style.unityTextOutlineColor = Color.black;
        }

        /// <summary>A rounded button: the site's gradient (or a plain colour set after), text in `ink`.</summary>
        internal static VisualElement Pill(Texture2D bg, Color ink)
        {
            var p = new VisualElement();
            p.style.flexDirection = FlexDirection.Row;
            p.style.alignItems = Align.Center;
            p.style.justifyContent = Justify.Center;
            p.style.minHeight = 66;
            p.style.paddingLeft = p.style.paddingRight = 36;
            p.style.color = ink;
            Radius(p, 33);
            if (bg != null) p.style.backgroundImage = new StyleBackground(bg);
            return p;
        }

        /// <summary>Her face icon in a circle with a ring of her colour on white.</summary>
        VisualElement Face(int cid, float size, float ring)
        {
            var f = new VisualElement { pickingMode = PickingMode.Ignore };
            f.style.width = f.style.height = size;
            f.style.flexShrink = 0; // (a circle, never squeezed into a ring)
            f.style.backgroundColor = Color.white;
            if (icons.TryGetValue(cid, out var tex) && tex != null) f.style.backgroundImage = new StyleBackground(tex);
            Radius(f, size / 2);
            Border(f, ring, MemberColors.TryGetValue(cid, out var c) ? c : Color.white);
            return f;
        }

        internal static void Radius(VisualElement e, float r) =>
            e.style.borderTopLeftRadius = e.style.borderTopRightRadius = e.style.borderBottomLeftRadius = e.style.borderBottomRightRadius = r;

        internal static void Border(VisualElement e, float w, Color c)
        {
            e.style.borderLeftWidth = e.style.borderRightWidth = e.style.borderTopWidth = e.style.borderBottomWidth = w;
            e.style.borderLeftColor = e.style.borderRightColor = e.style.borderTopColor = e.style.borderBottomColor = c;
        }

        /// <summary>The story's little face icon (charamini_icon_face_sd), from tools/make_ui_assets.py's PNG (the store's is WebP).</summary>
        static Texture2D Icon(int cid)
        {
            return CampusMenu.Pictures.Local(Path.Combine("charaicon", $"charamini_icon_face_sd_{cid}_01.png"), TextureFormat.RGBA32);
        }

        static Texture2D Gradient(Color a, Color b, bool horizontal)
        {
            const int n = 64;
            var t = new Texture2D(horizontal ? n : 1, horizontal ? 1 : n, TextureFormat.RGBA32, false) { wrapMode = TextureWrapMode.Clamp };
            // (a vertical one goes from a at the bottom: a texture's rows are bottom-up)
            for (int i = 0; i < n; i++) t.SetPixel(horizontal ? i : 0, horizontal ? 0 : i, Color.Lerp(a, b, i / (n - 1f)));
            t.Apply();
            return t;
        }

        /// <summary>
        /// Her arrow, Minimap.tsx's path (M0 8 L6 -6 L0 -3 L-6 -6 Z in a 20-unit box, pointing down): the arrow's pink with a
        /// white edge 1.6 wide, drawn into the element's box.
        /// </summary>
        static void DrawArrow(MeshGenerationContext ctx)
        {
            var r = ctx.visualElement.contentRect;
            Vector2 At(float x, float y) => new Vector2((x + 10) / 20 * r.width, (y + 10) / 20 * r.height);
            var p = ctx.painter2D;
            p.BeginPath();
            p.MoveTo(At(0, 8));
            p.LineTo(At(6, -6));
            p.LineTo(At(0, -3));
            p.LineTo(At(-6, -6));
            p.ClosePath();
            p.fillColor = Arrow;
            p.Fill();
            p.strokeColor = Color.white;
            p.lineWidth = 1.6f / 20 * r.width;
            p.lineJoin = LineJoin.Round;
            p.Stroke();
        }

        static Color Hex(string s) => ColorUtility.TryParseHtmlString(s, out var c) ? c : Color.magenta;
    }
}
